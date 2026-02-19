import 'dotenv/config';
import { PrismaClient, RoleName } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  for (const name of Object.values(RoleName)) {
    await prisma.role.upsert({ where: { name }, update: {}, create: { name } });
  }

  const adminRole = await prisma.role.findUniqueOrThrow({ where: { name: RoleName.ADMIN } });
  const passwordHash = await bcrypt.hash('admin123', 10);
  const admin = await prisma.user.upsert({
    where: { email: 'admin@comicrepublic.internal' },
    update: {},
    create: { email: 'admin@comicrepublic.internal', name: 'Admin User', passwordHash, roleId: adminRole.id }
  });

  const project = await prisma.project.upsert({
    where: { id: 'seed-project' },
    update: {},
    create: { id: 'seed-project', name: 'Origin Project', description: 'Seed project', createdById: admin.id }
  });

  await prisma.projectMembership.upsert({
    where: { id: 'seed-membership' },
    update: {},
    create: { id: 'seed-membership', projectId: project.id, userId: admin.id }
  });

  const providerNames = ['NanoBanana', 'NanoBanana Pro', 'Imagen 4', 'Imagen 4 Pro', 'External Provider'];
  for (const name of providerNames) {
    const provider = await prisma.modelProvider.upsert({ where: { name }, update: {}, create: { name } });
    await prisma.modelVersion.create({ data: { name, version: 'mock-v1', providerId: provider.id } }).catch(() => {});
  }

  const presets = ['Comic panel inked','Painterly cover art','Toy product render','Cinematic live action frame','3D clay turnaround','Marketing poster clean','Social media square'];
  for (const presetName of presets) {
    await prisma.preset.create({ data: { name: presetName, createdById: admin.id, versions: { create: { version: 1, config: { presetName } } } } }).catch(() => {});
  }

  console.log('seeded. admin login: admin@comicrepublic.internal / admin123');
}

main().finally(() => prisma.$disconnect());
