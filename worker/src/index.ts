import 'dotenv/config';
import { Worker } from 'bullmq';
import IORedis from 'ioredis';
import { PrismaClient, JobStatus, GenerationMode, AssetStatus } from '@prisma/client';

const prisma = new PrismaClient();
const connection = new IORedis(process.env.REDIS_URL || 'redis://localhost:6379', { maxRetriesPerRequest: null });

const deterministicMedia = (id: string, kind: 'image' | 'video') => `mock://${kind}/${id.slice(0, 8)}`;

new Worker('generation', async (job) => {
  const jobId = job.data.generationJobId as string;
  await prisma.generationJob.update({ where: { id: jobId }, data: { status: JobStatus.RUNNING } });
  await prisma.activityEvent.create({ data: { type: 'job.started', message: 'Job started', metadata: { jobId } } });
  await new Promise((r) => setTimeout(r, 500));

  const gj = await prisma.generationJob.findUniqueOrThrow({ where: { id: jobId } });
  const asset = await prisma.asset.create({
    data: {
      projectId: gj.projectId,
      characterId: gj.characterId,
      title: `${gj.type} output ${new Date().toISOString()}`,
      status: gj.mode === GenerationMode.EXPLORATION ? AssetStatus.EXPLORATION : AssetStatus.WORK_IN_PROGRESS,
      createdById: gj.userId,
      versions: {
        create: {
          version: 1,
          storageKey: deterministicMedia(gj.id, gj.type.includes('video') ? 'video' : 'image'),
          previewKey: deterministicMedia(gj.id, 'image'),
          mode: gj.mode,
          provider: gj.provider,
          modelName: gj.modelName,
          modelVersion: gj.modelVersion,
          presetUsed: gj.presetId || undefined,
          parameters: gj.payload,
          seed: 42,
          prompt: String((gj.payload as any).prompt || 'mock prompt'),
          negativePrompt: String((gj.payload as any).negativePrompt || ''),
          watermarkApplied: gj.mode === GenerationMode.EXPLORATION
        }
      }
    }
  });

  await prisma.generationJob.update({ where: { id: gj.id }, data: { status: JobStatus.COMPLETED, outputAssetId: asset.id } });
  await prisma.activityEvent.create({ data: { type: 'job.completed', message: 'Job completed', metadata: { jobId, assetId: asset.id } } });
}, { connection });

new Worker('training', async (job) => {
  await prisma.activityEvent.create({ data: { type: 'training.started', message: 'Training started', metadata: job.data } });
  await new Promise((r) => setTimeout(r, 800));
  await prisma.activityEvent.create({ data: { type: 'training.completed', message: 'Training completed', metadata: job.data } });
}, { connection });

console.log('worker started');
