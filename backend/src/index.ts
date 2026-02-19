import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { PrismaClient, RoleName, GenerationMode, JobStatus, AssetStatus } from '@prisma/client';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import nodemailer from 'nodemailer';
import { S3Client } from '@aws-sdk/client-s3';

const prisma = new PrismaClient();
const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '10mb' }));

const redis = new IORedis(process.env.REDIS_URL || 'redis://localhost:6379', { maxRetriesPerRequest: null });
const generationQueue = new Queue('generation', { connection: redis });
const trainingQueue = new Queue('training', { connection: redis });

const s3 = new S3Client({
  region: process.env.S3_REGION || 'us-east-1',
  endpoint: process.env.S3_ENDPOINT,
  credentials: process.env.S3_ACCESS_KEY ? { accessKeyId: process.env.S3_ACCESS_KEY, secretAccessKey: process.env.S3_SECRET_KEY || '' } : undefined,
  forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true'
});
void s3;

const emailTransport = process.env.EMAIL_PROVIDER === 'smtp'
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined
    })
  : null;

const clients = new Set<express.Response>();
const pushEvent = async (type: string, message: string, metadata?: unknown, userId?: string) => {
  const evt = await prisma.activityEvent.create({ data: { type, message, metadata: metadata as any, userId } });
  for (const res of clients) res.write(`data: ${JSON.stringify(evt)}\n\n`);
};

const rolePriority: Record<RoleName, number> = {
  ADMIN: 1,
  CREATIVE_DIRECTOR: 2,
  ARTIST_DESIGNER: 5,
  ANIMATOR_3D_ARTIST: 5,
  MARKETING: 7,
  VIEWER_REVIEWER: 99
};
const batchCapByRole: Record<RoleName, number> = {
  ADMIN: 50,
  CREATIVE_DIRECTOR: 50,
  ARTIST_DESIGNER: 10,
  ANIMATOR_3D_ARTIST: 10,
  MARKETING: 5,
  VIEWER_REVIEWER: 0
};

const auth = async (req: any, res: any, next: any) => {
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET || 'dev') as { uid: string };
    const user = await prisma.user.findUnique({ where: { id: payload.uid }, include: { role: true } });
    if (!user) return res.status(401).json({ error: 'Invalid session' });
    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: 'Unauthorized' });
  }
};

const requireRole = (...roles: RoleName[]) => (req: any, res: any, next: any) => {
  if (!roles.includes(req.user.role.name)) return res.status(403).json({ error: 'Forbidden' });
  next();
};

const notify = async (userId: string, title: string, body: string, type: string) => {
  await prisma.notification.create({ data: { userId, title, body, type } });
  if (emailTransport) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (user) await emailTransport.sendMail({ from: process.env.EMAIL_FROM, to: user.email, subject: title, text: body });
  }
};

app.get('/health', (_req, res) => res.json({ ok: true }));
app.get('/events', auth, (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  clients.add(res);
  req.on('close', () => clients.delete(res));
});

app.post('/auth/login', async (req, res) => {
  const { email, password } = req.body;
  const user = await prisma.user.findUnique({ where: { email }, include: { role: true } });
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) return res.status(401).json({ error: 'Invalid credentials' });
  const token = jwt.sign({ uid: user.id }, process.env.JWT_SECRET || 'dev', { expiresIn: '7d' });
  res.json({ token, user: { id: user.id, email: user.email, name: user.name, role: user.role.name } });
});
app.get('/auth/me', auth, (req: any, res) => res.json({ user: { id: req.user.id, email: req.user.email, name: req.user.name, role: req.user.role.name } }));

app.get('/dashboard', auth, async (req: any, res) => {
  const [projects, assets, jobs, events] = await Promise.all([
    prisma.project.count(), prisma.asset.count(), prisma.generationJob.count(), prisma.activityEvent.findMany({ take: 30, orderBy: { createdAt: 'desc' } })
  ]);
  res.json({ stats: { projects, assets, jobs }, events, role: req.user.role.name });
});

app.get('/notifications', auth, async (req: any, res) => res.json(await prisma.notification.findMany({ where: { userId: req.user.id }, orderBy: { createdAt: 'desc' } })));
app.post('/notifications/preferences', auth, async (_req, res) => res.json({ saved: true }));

app.get('/projects', auth, async (_req, res) => res.json(await prisma.project.findMany({ include: { memberships: true } })));
app.post('/projects', auth, async (req: any, res) => {
  const project = await prisma.project.create({ data: { name: req.body.name, description: req.body.description, createdById: req.user.id } });
  await prisma.projectMembership.create({ data: { projectId: project.id, userId: req.user.id } });
  await pushEvent('project.created', `Project ${project.name} created`, { projectId: project.id }, req.user.id);
  res.json(project);
});

app.get('/characters', auth, async (req: any, res) => {
  const all = [RoleName.ADMIN, RoleName.CREATIVE_DIRECTOR].includes(req.user.role.name);
  const chars = all ? await prisma.character.findMany() : await prisma.character.findMany({ where: { project: { memberships: { some: { userId: req.user.id } } } } });
  res.json(chars);
});
app.post('/characters', auth, async (req, res) => res.json(await prisma.character.create({ data: { name: req.body.name, projectId: req.body.projectId } })));

app.get('/datasets', auth, async (_req, res) => res.json(await prisma.dataset.findMany({ include: { items: true } })));
app.post('/datasets', auth, async (req, res) => res.json(await prisma.dataset.create({ data: { name: req.body.name, projectId: req.body.projectId } })));
app.post('/datasets/:id/items', auth, async (req, res) => res.json(await prisma.datasetItem.create({ data: { datasetId: req.params.id, fileKey: req.body.fileKey, metadata: req.body.metadata || {} } })));

app.get('/presets', auth, async (_req, res) => res.json(await prisma.preset.findMany({ include: { versions: true } })));
app.post('/presets', auth, requireRole(RoleName.ADMIN, RoleName.CREATIVE_DIRECTOR), async (req: any, res) => {
  const preset = await prisma.preset.create({ data: { name: req.body.name, createdById: req.user.id, versions: { create: { version: 1, config: req.body.config || {} } } }, include: { versions: true } });
  res.json(preset);
});

app.get('/models', auth, async (_req, res) => res.json(await prisma.modelVersion.findMany({ include: { provider: true } })));
app.post('/models/retire/:id', auth, requireRole(RoleName.ADMIN, RoleName.CREATIVE_DIRECTOR), async (req, res) => res.json(await prisma.modelVersion.update({ where: { id: req.params.id }, data: { retired: true } })));

app.get('/assets', auth, async (req, res) => {
  const q = String(req.query.q || '');
  const assets = await prisma.asset.findMany({ where: q ? { title: { contains: q, mode: 'insensitive' } } : {}, include: { versions: true, tags: true } });
  res.json(assets);
});

app.post('/generate', auth, async (req: any, res) => {
  if (req.user.role.name === RoleName.VIEWER_REVIEWER) return res.status(403).json({ error: 'Viewer cannot generate' });
  const count = Number(req.body.batchCount || 1);
  const cap = batchCapByRole[req.user.role.name];
  if (count > cap) return res.status(400).json({ error: `Batch cap exceeded (${cap})` });
  const pending = await prisma.generationJob.count({ where: { userId: req.user.id, status: { in: [JobStatus.QUEUED, JobStatus.RUNNING] } } });
  if (pending + count > 200) return res.status(400).json({ error: 'Too many active jobs' });
  const job = await prisma.generationJob.create({ data: {
    projectId: req.body.projectId,
    characterId: req.body.characterId,
    userId: req.user.id,
    type: req.body.type,
    mode: req.body.mode === 'CANON' ? GenerationMode.CANON : GenerationMode.EXPLORATION,
    provider: req.body.provider,
    modelName: req.body.modelName,
    modelVersion: req.body.modelVersion || 'mock-v1',
    presetId: req.body.presetId,
    payload: req.body,
    priority: rolePriority[req.user.role.name]
  } });
  await generationQueue.add('generation', { generationJobId: job.id }, { priority: job.priority });
  await pushEvent('job.started', `Generation job queued (${job.type})`, { jobId: job.id }, req.user.id);
  res.json(job);
});

app.get('/jobs', auth, async (req: any, res) => res.json(await prisma.generationJob.findMany({ where: req.user.role.name === RoleName.ADMIN ? {} : { userId: req.user.id }, orderBy: { createdAt: 'desc' } })));

app.post('/review/submit', auth, async (req: any, res) => {
  const task = await prisma.approvalTask.create({ data: { assetId: req.body.assetId, assigneeId: req.body.assigneeId } });
  await notify(req.body.assigneeId, 'Review assigned', 'A new asset needs your review', 'review_assigned');
  await pushEvent('asset.submitted', `Asset submitted for review`, { taskId: task.id }, req.user.id);
  res.json(task);
});
app.get('/review/tasks', auth, async (req: any, res) => res.json(await prisma.approvalTask.findMany({ where: req.user.role.name === RoleName.ADMIN ? {} : { assigneeId: req.user.id }, include: { asset: true } })));
app.post('/review/tasks/:id/decision', auth, async (req: any, res) => {
  const approved = req.body.decision === 'approve';
  const task = await prisma.approvalTask.update({ where: { id: req.params.id }, data: { status: approved ? 'approved' : 'rejected', reason: req.body.reason } });
  const asset = await prisma.asset.update({ where: { id: task.assetId }, data: { status: approved ? AssetStatus.APPROVED : AssetStatus.WORK_IN_PROGRESS } });
  await pushEvent(approved ? 'asset.approved' : 'asset.rejected', `Asset ${approved ? 'approved' : 'rejected'}`, { assetId: asset.id }, req.user.id);
  res.json({ task, asset });
});
app.post('/review/promote/:assetId', auth, requireRole(RoleName.ADMIN, RoleName.CREATIVE_DIRECTOR), async (req: any, res) => {
  const asset = await prisma.asset.update({ where: { id: req.params.assetId }, data: { isCanon: true, status: AssetStatus.FINAL, locked: true } });
  await pushEvent('asset.promoted', 'Asset promoted to canon', { assetId: asset.id }, req.user.id);
  res.json(asset);
});

app.get('/admin/users', auth, requireRole(RoleName.ADMIN), async (_req, res) => res.json(await prisma.user.findMany({ include: { role: true } })));
app.post('/admin/users', auth, requireRole(RoleName.ADMIN), async (req, res) => {
  const role = await prisma.role.findUniqueOrThrow({ where: { name: req.body.role } });
  const passwordHash = await bcrypt.hash(req.body.password || 'changeme123', 10);
  res.json(await prisma.user.create({ data: { email: req.body.email, name: req.body.name, roleId: role.id, passwordHash } }));
});

app.get('/admin/queues', auth, requireRole(RoleName.ADMIN), async (_req, res) => {
  const [waiting, active, failed] = await Promise.all([generationQueue.getWaitingCount(), generationQueue.getActiveCount(), generationQueue.getFailedCount()]);
  res.json({ generation: { waiting, active, failed }, redis: process.env.REDIS_URL });
});

app.get('/workspace-layouts', auth, async (req: any, res) => {
  res.json({
    roleDefault: { panels: req.user.role.name === RoleName.MARKETING ? ['prompt', 'preset', 'preview'] : ['prompt', 'controls', 'queue', 'preview'] },
    userSaved: []
  });
});
app.post('/workspace-layouts', auth, async (_req, res) => res.json({ saved: true }));

app.get('/bootstrap', auth, async (_req, res) => {
  res.json({ providers: ['NanoBanana', 'NanoBanana Pro', 'Imagen 4', 'Imagen 4 Pro', 'External Provider'], modes: ['CANON', 'EXPLORATION'] });
});

const port = Number(process.env.BACKEND_PORT || 4000);
app.listen(port, () => console.log(`backend on :${port}`));
