import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import request from 'supertest';
import { crearPrisma } from '../src/prisma.js';
import { crearApp } from '../src/app.js';
import { comprobarImagenes, seed } from '../prisma/seed.js';

let directorio: string;
let db: ReturnType<typeof crearPrisma>;
let app: ReturnType<typeof crearApp>;

before(async () => {
  directorio = await mkdtemp(join(tmpdir(), 'wineway-imagenes-'));
  const url = `file:${join(directorio, 'test.db')}`;
  execFileSync('node', ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'pipe',
  });
  db = crearPrisma(url);
  await seed(db);
  app = crearApp(db);
});
after(async () => {
  await db?.$disconnect();
  if (directorio) await rm(directorio, { recursive: true, force: true });
});

test('la base guarda rutas relativas, sin links a internet', async () => {
  const bodega = await db.bodega.findUniqueOrThrow({ where: { id: 'catena-zapata' } });
  assert.deepEqual(bodega.fotos, ['/api/imagenes/bodegas/catena-zapata.jpg']);
  const vino = await db.vino.findUniqueOrThrow({ where: { id: 'catena-malbec-argentino' } });
  assert.equal(vino.imagenUrl, '/api/imagenes/vinos/catena-malbec-argentino.jpg');
  const externas = await db.vino.count({ where: { imagenUrl: { startsWith: 'http' } } });
  assert.equal(externas, 0);
});

test('la API arma la URL completa con el host del pedido (no hay IP en el .env)', async () => {
  const res = await request(app)
    .get('/api/bodegas/catena-zapata')
    .set('Host', '192.168.0.15:3001')
    .expect(200);
  const base = 'http://192.168.0.15:3001/api/imagenes';
  assert.equal(res.body.imagen.uri, `${base}/bodegas/catena-zapata.jpg`);
  assert.equal(res.body.fotos[0], `${base}/bodegas/catena-zapata.jpg`);
  const vino = res.body.vinos.find((v: { id: string }) => v.id === 'catena-malbec-argentino');
  assert.equal(vino.imagenUrl, `${base}/vinos/catena-malbec-argentino.jpg`);

  const otraIp = await request(app)
    .get('/api/vinos/catena-malbec-argentino')
    .set('Host', 'localhost:3001')
    .expect(200);
  assert.equal(
    otraIp.body.imagenUrl,
    'http://localhost:3001/api/imagenes/vinos/catena-malbec-argentino.jpg',
  );
});

test('Express sirve la imagen guardada en el servidor', async () => {
  const res = await request(app).get('/api/imagenes/bodegas/catena-zapata.jpg').expect(200);
  assert.match(res.headers['content-type'], /^image\/jpeg/);
  assert.ok(res.body.length > 1000);
});

test('una imagen que no existe devuelve 404 con mensaje propio', async () => {
  const res = await request(app).get('/api/imagenes/vinos/no-existe.jpg').expect(404);
  assert.deepEqual(res.body, {
    error: { codigo: 'NO_ENCONTRADO', mensaje: 'Imagen inexistente.' },
  });
});

test('el seed se corta si falta el archivo de una imagen', () => {
  assert.throws(
    () =>
      comprobarImagenes([
        { id: 'x', fotos: [], vinos: [{ id: 'vino-x', imagenUrl: '/api/imagenes/vinos/vino-x.jpg' }] },
      ]),
    { message: 'Falta la imagen public/imagenes/vinos/vino-x.jpg (vino-x)' },
  );
});
