import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import request from 'supertest';
import { crearPrisma } from '../src/prisma.js';
import { crearApp } from '../src/app.js';
import { seed } from '../prisma/seed.js';

let directorio: string;
let db: ReturnType<typeof crearPrisma>;
let app: ReturnType<typeof crearApp>;
let token: string;
let otroToken: string;
let usuarioId: string;
const registro = {
  nombre: 'Valentina',
  apellido: 'Prueba',
  email: 'VAL@EXAMPLE.COM',
  username: 'VinoFan',
  password: 'VinoSeguro1!',
  fechaNacimiento: '2000-01-01',
};
// Turnos fijos reales de Zuccardi: 09:30, 11:00, 12:30 y 15:00 (hora de Mendoza, UTC-3), todos los días.
const visita = { experienciaId: 'zuccardi-piedra-infinita', inicio: '2030-01-07T12:30:00Z' };
const rutaBody = {
  nombre: 'Mi ruta',
  fechaInicio: '2030-01-07',
  cantidadDias: 1,
  cantidadPersonas: 3,
  presupuestoPersonaCentavos: 20000000,
  parametros: { preferencias: ['Paisajes'] },
  visitas: [visita],
};
const auth = () => ({ Authorization: `Bearer ${token}` });

before(async () => {
  directorio = await mkdtemp(join(tmpdir(), 'wineway-test-'));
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

test('health no depende de tener conexión a la BD', async () => {
  const sinBD = crearApp({} as typeof db);
  await request(sinBD).get('/api/health').expect(200);
});
test('seed idempotente y catálogo/rating vienen de SQLite', async () => {
  const antes = await db.bodega.count();
  await seed(db);
  assert.equal(await db.bodega.count(), antes);
  const res = await request(app).get('/api/bodegas').expect(200);
  assert.ok(res.body.items.length >= 6);
  const b = res.body.items.find((b: { id: string }) => b.id === 'catena-zapata');
  assert.equal(b.ratingFuente, 'DEMOSTRACION');
  assert.equal(b.ratingWineWay, null);
  await db.bodega.update({ where: { id: b.id }, data: { ratingDemostracion: 3.7 } });
  assert.equal((await request(app).get(`/api/bodegas/${b.id}`)).body.rating, 3.7);
});
test('seed incluye los vinos y experiencias publicados de Anaia', async () => {
  const anaia = await db.bodega.findUnique({
    where: { id: 'anaia' },
    include: { vinos: true, experiencias: { include: { horarios: true } } },
  });
  assert.ok(anaia);
  assert.equal(anaia.vinos.length, 23);
  assert.deepEqual(
    anaia.vinos.map((vino) => vino.nombre).sort(),
    [
      'Blanco de Agrelo',
      'Cabernet Franc',
      'Cabernet Sauvignon',
      'Cofermentado',
      'Disruptivo Malbec',
      'Disruptivo Merlot',
      'Disruptivo Petit Verdot',
      'Disruptivo Pinot Noir',
      'Disruptivo Syrah',
      'Gran Cabernet Franc',
      'Gran Cabernet Sauvignon',
      'Gran Malbec',
      'Gran Rosé',
      'Gran Rosé Extra Brut',
      'Gran Sauvignon Blanc',
      'Gran Viognier',
      'Grand Assemblage Malbec Cabernet Sauvignon',
      'Malbec',
      'Oblivion Blend',
      'Oblivion Cabernet Sauvignon',
      'Rosé',
      'Sauvignon Blanc',
      'Tinto de Agrelo',
    ].sort(),
  );
  assert.deepEqual(
    anaia.experiencias.map((experiencia) => experiencia.id).sort(),
    ['anaia-supreme', 'anaia-visita'].sort(),
  );
  assert.ok(anaia.experiencias.every((experiencia) => experiencia.horarios.length > 0));
});
test('seed incorpora Alpamanta y Pulenta con vinos y horarios contrastados', async () => {
  const alpamanta = await db.bodega.findUnique({
    where: { id: 'alpamanta' },
    include: { vinos: { include: { cepas: true } }, experiencias: { include: { horarios: true } } },
  });
  const pulenta = await db.bodega.findUnique({
    where: { id: 'pulenta-estate' },
    include: { vinos: { include: { cepas: true } }, experiencias: { include: { horarios: true } } },
  });
  assert.ok(alpamanta);
  assert.ok(pulenta);
  assert.equal(alpamanta.localidad, 'Ugarteche');
  assert.equal(alpamanta.vinos.length, 13);
  assert.equal(alpamanta.experiencias.length, 5);
  assert.ok(alpamanta.vinos.some((vino) => vino.nombre === 'Alpamanta Cabernet Sauvignon / Cabernet Franc'));
  assert.deepEqual(
    alpamanta.experiencias.map((experiencia) => experiencia.id).sort(),
    ['alpamanta-arte-vino', 'alpamanta-bienestar', 'alpamanta-naturaleza', 'alpamanta-picnic', 'alpamanta-visita'].sort(),
  );
  assert.ok(alpamanta.experiencias.every((experiencia) => experiencia.horarios.length > 0));
  assert.ok(alpamanta.experiencias.every((experiencia) => experiencia.horarios.every((horario) => horario.dia >= 1 && horario.dia <= 6)));
  const visitaAlpamanta = alpamanta.experiencias.find((experiencia) => experiencia.id === 'alpamanta-visita');
  assert.ok(visitaAlpamanta);
  assert.equal(visitaAlpamanta.duracionMin, 90);
  assert.equal(visitaAlpamanta.horarios.length, 18);
  assert.match(visitaAlpamanta.descripcion, /10:00, 12:00 y 15:00/);
  assert.ok(visitaAlpamanta.horarios.some((horario) => horario.dia === 1 && horario.desde === 600));
  assert.ok(visitaAlpamanta.horarios.some((horario) => horario.dia === 6 && horario.desde === 900));
  assert.ok(visitaAlpamanta.horarios.every((horario) => horario.dia <= 6));
  assert.equal(pulenta.localidad, 'Agrelo');
  assert.equal(pulenta.vinos.length, 5);
  assert.equal(pulenta.experiencias.length, 1);
  assert.ok(pulenta.vinos.some((vino) => vino.nombre === 'La Flor Sauvignon Blanc'));
  const visitaPulenta = pulenta.experiencias.find((experiencia) => experiencia.id === 'pulenta-visita-degustacion');
  assert.ok(visitaPulenta);
  assert.equal(visitaPulenta.duracionMin, 75);
  assert.ok(visitaPulenta.horarios.some((horario) => horario.dia === 6 && horario.desde === 570));
});
test('catálogo filtra y pagina; datos inválidos devuelven 400', async () => {
  const r = await request(app).get('/api/bodegas?zona=Valle%20de%20Uco&limite=1').expect(200);
  assert.equal(r.body.items.length, 1);
  assert.ok(r.body.total > 1);
  await request(app).get('/api/bodegas?limite=-1').expect(400);
  await request(app).get('/api/bodegas?lat=hola&lng=0').expect(400);
});
test('filtros incompatibles y distancia sin coordenadas se rechazan', async () => {
  await request(app).get('/api/bodegas?precioMin=100&precioMax=50').expect(400);
  await request(app).get('/api/bodegas?distanciaMaxKm=10').expect(400);
});
// Recorre todas las páginas de una consulta para comparar contra la base sin paginar.
async function todasLasPaginas(query: string) {
  const items: { id: string }[] = [];
  for (let pagina = 1; ; pagina++) {
    const r = await request(app).get(`/api/bodegas?${query}&limite=10&pagina=${pagina}`).expect(200);
    items.push(...r.body.items);
    if (!r.body.items.length || items.length >= r.body.total) return { items, total: r.body.total };
  }
}
test('la paginación la hace la base: páginas sin repetir, orden estable y total real', async () => {
  const activas = await db.bodega.count({ where: { activa: true } });
  const p1 = (await request(app).get('/api/bodegas?limite=10&pagina=1').expect(200)).body;
  const p2 = (await request(app).get('/api/bodegas?limite=10&pagina=2').expect(200)).body;
  assert.equal(p1.items.length, 10);
  assert.equal(p1.total, activas);
  const ids1 = new Set(p1.items.map((b: { id: string }) => b.id));
  assert.ok(p2.items.every((b: { id: string }) => !ids1.has(b.id)));
  const { items } = await todasLasPaginas('');
  assert.equal(new Set(items.map((b) => b.id)).size, activas);
});
test('rating, característica y recomendada se filtran antes de paginar', async () => {
  const r = (await request(app).get('/api/bodegas?ratingMin=4.5&limite=1').expect(200)).body;
  assert.equal(r.total, await db.bodega.count({ where: { activa: true, ratingDemostracion: { gte: 4.5 } } }));
  assert.ok(r.items.every((b: { rating: number }) => b.rating >= 4.5));
  const conPaisajes = (await db.bodega.findMany({ where: { activa: true } })).filter((b) =>
    (b.caracteristicas as string[]).includes('Paisajes'),
  ).length;
  const c = (await request(app).get('/api/bodegas?caracteristica=Paisajes&limite=1').expect(200)).body;
  assert.equal(c.total, conPaisajes);
  const rec = (await request(app).get('/api/bodegas?recomendada=true').expect(200)).body;
  assert.equal(rec.total, await db.bodega.count({ where: { activa: true, recomendada: true } }));
  assert.ok(rec.items.every((b: { recomendada: boolean }) => b.recomendada));
});
test('el precio promedio se filtra en la base y el total cuenta sólo las que cumplen', async () => {
  const { items: todas } = await todasLasPaginas('');
  const precios = (todas as unknown as { precioPromedioCentavos: number | null }[])
    .map((b) => b.precioPromedioCentavos)
    .filter((p): p is number => p !== null)
    .sort((a, b) => a - b);
  const tope = precios[Math.floor(precios.length / 2)];
  const r = (await request(app).get(`/api/bodegas?precioMax=${tope}&limite=1`).expect(200)).body;
  assert.equal(r.items.length, 1);
  assert.equal(r.total, precios.filter((p) => p <= tope).length);
  const { items } = await todasLasPaginas(`precioMin=${tope}`);
  assert.ok(
    (items as unknown as { precioPromedioCentavos: number | null }[]).every(
      (b) => b.precioPromedioCentavos !== null && b.precioPromedioCentavos >= tope,
    ),
  );
});
test('la distancia se filtra en la base con Pitágoras', async () => {
  // Centro de Mendoza.
  const punto = 'lat=-32.8895&lng=-68.8458';
  const { items } = await todasLasPaginas(`${punto}&distanciaMaxKm=25`);
  const cercanas = items as unknown as { distanciaKm: number }[];
  assert.ok(cercanas.length > 0);
  assert.ok(cercanas.every((b) => b.distanciaKm <= 25));
  const { total: todas } = await todasLasPaginas(punto);
  assert.ok(cercanas.length < todas);
});
test('Express recibe de la base sólo las filas de la página, con todos los filtros', async () => {
  // Intercepta cada bodega.findMany y anota cuántas filas devolvió SQLite.
  const filas: number[] = [];
  const espiada = db.$extends({
    query: {
      bodega: {
        async findMany({ args, query }) {
          const resultado = await query(args);
          filas.push(resultado.length);
          return resultado;
        },
      },
    },
  }) as unknown as typeof db;
  const appEspiada = crearApp(espiada);
  const consultas = [
    'limite=2',
    'limite=2&ratingMin=3',
    'limite=2&caracteristica=Paisajes',
    'limite=2&precioMax=99999999',
    'limite=2&lat=-32.8895&lng=-68.8458&distanciaMaxKm=200',
  ];
  for (const q of consultas) {
    filas.length = 0;
    const r = (await request(appEspiada).get(`/api/bodegas?${q}`).expect(200)).body;
    assert.equal(r.items.length, 2, q);
    assert.deepEqual(filas, [2], q);
  }
});
test('la búsqueda también encuentra por zona', async () => {
  const r = (await request(app).get('/api/bodegas?busqueda=Valle%20de%20Uco').expect(200)).body;
  assert.equal(r.total, await db.bodega.count({ where: { activa: true, zona: 'Valle de Uco' } }));
});
test('las opciones de filtros salen sin repetidos de la base, sin traer bodegas ni vinos enteros', async () => {
  // Anota cada operación de Prisma que ejecuta el endpoint.
  const operaciones: string[] = [];
  const espiada = db.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          operaciones.push(`${model}.${operation}`);
          return query(args);
        },
      },
    },
  }) as unknown as typeof db;
  const r = (await request(crearApp(espiada)).get('/api/catalogo/filtros').expect(200)).body;
  // findMany de Bodega o Vino traería una fila por bodega o por vino para deduplicar en JS.
  assert.ok(!operaciones.includes('Bodega.findMany'), operaciones.join(', '));
  assert.ok(!operaciones.includes('Vino.findMany'), operaciones.join(', '));

  // Mismo contenido que antes: valores distintos de las bodegas activas y de los vinos.
  const bodegas = await db.bodega.findMany({ where: { activa: true } });
  const vinos = await db.vino.findMany();
  const distintos = (valores: (string | null)[]) =>
    [...new Set(valores.filter((v): v is string => v !== null))].sort();
  assert.deepEqual(r.zonas, distintos(bodegas.map((b) => b.zona)));
  assert.deepEqual(r.tiposBodega, distintos(bodegas.map((b) => b.tipo)));
  assert.deepEqual(r.caracteristicas, distintos(bodegas.flatMap((b) => b.caracteristicas as string[])));
  assert.deepEqual(r.tiposVino, distintos(vinos.map((v) => v.tipo)));
  assert.deepEqual(r.perfilesVino, distintos(vinos.map((v) => v.perfil)));
});
test('escaneo encuentra el código exacto del catálogo y descarta uno desconocido sin consultar afuera', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.error());
  const vino = await db.vino.findUniqueOrThrow({ where: { id: 'zuccardi-serie-a-malbec' } });
  const { body } = await request(app).get(`/api/vinos/escaneo/${vino.codigoBarras}`).expect(200);
  assert.equal(body.origen, 'CATALOGO');
  assert.equal(body.vino.id, vino.id);
  await request(app).get('/api/vinos/escaneo/0000000000000').expect(400);
  assert.equal(fetch.mock.callCount(), 0);
  await request(app).get(`/api/vinos/codigo/${vino.codigoBarras}`).expect(404);
});
test('el catálogo admite vinos sin código y trae los EAN verificados del archivo', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.error());
  assert.ok((await db.vino.count({ where: { codigoBarras: null } })) > 1);
  assert.equal(await db.vino.count({ where: { codigoBarras: { not: null } } }), 43);
  const { body } = await request(app).get('/api/vinos/zuccardi-serie-a-malbec').expect(200);
  assert.equal(body.codigoBarras, '7791728022841');
  assert.equal('codigoDePrueba' in body, false);
  for (const [codigo, id] of [
    ['7790975198613', 'chandon-extra-brut'],
    ['7792319698636', 'norton-gernot-langes'],
    ['7798121940017', 'vistalba-corte-a'],
  ]) {
    const escaneo = await request(app).get(`/api/vinos/escaneo/${codigo}`).expect(200);
    assert.equal(escaneo.body.vino.id, id);
  }
});
test('UPC-A real de la botella se encuentra con 12 dígitos o como EAN-13 con 0 adelante', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.error());
  for (const codigo of ['763571852019', '0763571852019'])
    assert.equal(
      (await request(app).get(`/api/vinos/escaneo/${codigo}`).expect(200)).body.vino.id,
      'disruptivo-malbec',
    );
});
test('escaneo con una sesión vencida o inválida sigue como visitante', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.error());
  const sesion = await request(app).post('/api/auth/registro').send({
    ...registro, email: 'vencida@example.com', username: 'SesionVencida',
  }).expect(201);
  await db.sesion.updateMany({
    where: { usuario: { username: 'sesionvencida' } },
    data: { venceEn: new Date(Date.now() - 1000) },
  });
  for (const authorization of [`Bearer ${sesion.body.token}`, 'Bearer cualquiera', 'Basic abc']) {
    const { body } = await request(app)
      .get('/api/vinos/escaneo/7790975198613')
      .set('Authorization', authorization)
      .expect(200);
    assert.equal(body.origen, 'CATALOGO');
  }
  await request(app).get('/api/cava').set('Authorization', `Bearer ${sesion.body.token}`).expect(401);
});
test('escaneo sirve el catálogo local sin consultar proveedores externos', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.error());
  const { body } = await request(app).get('/api/vinos/escaneo/0763571852019').expect(200);
  assert.equal(body.origen, 'CATALOGO');
  assert.equal(body.vino.id, 'disruptivo-malbec');
  assert.equal(fetch.mock.callCount(), 0);
});
test('escaneo distingue código ausente o ajeno a vino de proveedor indisponible', async (t) => {
  const ruta = '/api/vinos/escaneo/0123456789012';
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }));
  await request(app).get('/api/vinos/escaneo/abc').expect(400);
  assert.equal(fetch.mock.callCount(), 0);
  await request(app).get(ruta).expect(404);
  fetch.mock.mockImplementation(async () => Response.json({
    ean: '0123456789012', producto: { nombre: 'DETERGENTE MAGISTRAL LIMON BOT 750 ML', marca: 'MAGISTRAL' },
  }));
  const detergente = await request(app).get(ruta).expect(422);
  assert.equal(detergente.body.error.codigo, 'PRODUCTO_NO_ES_VINO');
  assert.equal(detergente.body.error.mensaje, 'Este código corresponde a un producto que no es un vino.');
  const llamadas = fetch.mock.callCount();
  const url = encodeURIComponent('https://example.org/detergente');
  await request(app).get(`/api/vinos/escaneo/${url}`).expect(400);
  assert.equal(fetch.mock.callCount(), llamadas);
  // Si una fuente se cae, las otras sirven de respaldo: su respuesta es la que vale.
  fetch.mock.mockImplementation(async (url) =>
    new Response(null, { status: String(url).includes('hysmarcos.github.io') ? 500 : 404 }));
  await request(app).get(ruta).expect(404);
  // 503 solo cuando no respondió ninguna.
  fetch.mock.mockImplementation(async () => new Response(null, { status: 429 }));
  const indisponible = await request(app).get(ruta).expect(503);
  assert.equal(indisponible.body.error.codigo, 'BUSQUEDA_EXTERNA_NO_DISPONIBLE');
  fetch.mock.mockImplementation(async () => { throw new DOMException('timeout', 'TimeoutError'); });
  await request(app).get(ruta).expect(503);
});
test('escaneo consulta las fuentes a la vez y la primera que encuentra el vino cancela las demás', async (t) => {
  const codigo = '7798074865313';
  const canceladas: string[] = [];
  const fetch = t.mock.method(globalThis, 'fetch', (url: URL, opciones: RequestInit) => {
    if (url.hostname === 'hysmarcos.github.io') {
      assert.equal(url.pathname, `/superprecios-claros/v1/sku/${codigo}/NACIONAL.json`);
      return Promise.resolve(Response.json({
        ean: codigo,
        producto: { nombre: 'VINO TINTO MALBEC RESERVA SALENTEIN BOT 750 ML', marca: 'SALENTEIN' },
      }));
    }
    // Jumbo y Borrachines no contestan: solo terminan cuando se cancela su pedido.
    return new Promise<Response>((_, rechazar) => opciones.signal!.addEventListener('abort', () => {
      canceladas.push(url.hostname);
      rechazar(opciones.signal!.reason);
    }));
  });
  const { body } = await request(app).get(`/api/vinos/escaneo/${codigo}`).expect(200);
  assert.deepEqual(body, {
    origen: 'SEPA',
    vino: { codigoBarras: codigo, nombre: 'VINO TINTO MALBEC RESERVA SALENTEIN BOT 750 ML', bodegaNombre: 'SALENTEIN', tipo: 'Tinto' },
  });
  assert.equal(fetch.mock.callCount(), 3);
  assert.deepEqual(canceladas.sort(), ['borrachines.com.ar', 'www.jumbo.com.ar']);
});
test('Jumbo devuelve el EAN exacto sin deducir espumante de una categoría equivocada', async (t) => {
  const codigo = '7790000000010';
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    if (url.hostname !== 'www.jumbo.com.ar') return new Response(null, { status: 404 });
    assert.equal(url.searchParams.get('fq'), `alternateIds_Ean:${codigo}`);
    return Response.json([{
      productName: 'Vino El Enemigo Chardonnay 750 ml', brand: 'EL ENEMIGO',
      categories: ['/Bebidas/Espumantes/Chardonnay IV/'], items: [{ ean: codigo }],
      Variedad: ['Chardonnay'],
    }]);
  });
  const r = await request(app).get(`/api/vinos/escaneo/${codigo}`).expect(200);
  assert.equal(r.body.origen, 'JUMBO');
  assert.equal(r.body.vino.cepasTexto, 'Chardonnay');
  assert.equal(r.body.vino.tipo, undefined);
  assert.equal(await db.vino.count({ where: { codigoBarras: codigo } }), 0);
});
test('Borrachines precarga la cepa por SKU, sin modificar el catálogo compartido', async (t) => {
  const codigo = '7790000000027';
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    if (url.hostname !== 'borrachines.com.ar') return new Response(null, { status: 404 });
    assert.equal(url.searchParams.get('sku'), codigo);
    return Response.json([{
      sku: codigo, name: 'White Bones', brands: [{ name: 'Catena Zapata' }],
      categories: [{ slug: 'vino-blanco' }],
      attributes: [{ taxonomy: 'pa_cepa', terms: [{ name: 'Chardonnay' }] }],
    }]);
  });
  const r = await request(app).get(`/api/vinos/escaneo/${codigo}`).expect(200);
  assert.equal(r.body.origen, 'BORRACHINES');
  assert.equal(r.body.vino.cepasTexto, 'Chardonnay');
  assert.equal(await db.vino.count({ where: { codigoBarras: codigo } }), 0);
});
test('VinoCepa acepta porcentajes de 1 a 100 y la API los expone', async () => {
  const vino = await db.vino.findFirstOrThrow({ include: { cepas: true } });
  const asociacion = vino.cepas[0];
  assert.equal(
    (await request(app).get(`/api/vinos/${vino.id}`).expect(200)).body.cepas[0].porcentaje,
    null,
  );
  await assert.rejects(
    db.$executeRaw`UPDATE VinoCepa SET porcentaje = 0 WHERE vinoId = ${vino.id} AND cepaId = ${asociacion.cepaId}`,
  );
  await assert.rejects(
    db.$executeRaw`UPDATE VinoCepa SET porcentaje = 101 WHERE vinoId = ${vino.id} AND cepaId = ${asociacion.cepaId}`,
  );
  await db.$executeRaw`UPDATE VinoCepa SET porcentaje = 100 WHERE vinoId = ${vino.id} AND cepaId = ${asociacion.cepaId}`;
  assert.equal(
    (await request(app).get(`/api/vinos/${vino.id}`).expect(200)).body.cepas[0].porcentaje,
    100,
  );
});
test('registro exige mayoría, contraseña segura y fechas reales', async () => {
  for (const cambio of [
    { fechaNacimiento: '2020-01-01' },
    { fechaNacimiento: '2000-02-30' },
    { password: 'insegura' },
    { username: ' ' },
    { nombre: '' },
  ]) {
    await request(app)
      .post('/api/auth/registro')
      .send({ ...registro, ...cambio })
      .expect(400);
  }
});
test('registro normaliza, guarda hash y no devuelve secretos', async () => {
  const r = await request(app).post('/api/auth/registro').send(registro).expect(201);
  token = r.body.token;
  usuarioId = r.body.usuario.id;
  assert.equal(r.body.usuario.username, 'vinofan');
  assert.equal(r.body.usuario.passwordHash, undefined);
  const u = await db.usuario.findUniqueOrThrow({ where: { id: usuarioId } });
  assert.notEqual(u.passwordHash, registro.password);
  assert.notEqual((await db.sesion.findFirstOrThrow()).tokenHash, token);
  await request(app)
    .post('/api/auth/registro')
    .send({ ...registro, email: 'otra@example.com', username: 'vinofan' })
    .expect(409);
});
test('perfil solo actualiza campos válidos y conserva unicidad/normalización', async () => {
  const perfil = await request(app)
    .post('/api/auth/registro')
    .send({ ...registro, email: 'perfil@example.com', username: 'perfil' })
    .expect(201);
  const autorizado = () => ({ Authorization: `Bearer ${perfil.body.token}` });
  const inicial = await request(app).get('/api/yo').set(autorizado()).expect(200);
  assert.equal(inicial.body.email, 'perfil@example.com');
  await request(app).patch('/api/yo').set(autorizado()).send({ email: 'no-es-mail' }).expect(400);
  await request(app)
    .patch('/api/yo')
    .set(autorizado())
    .send({ fechaNacimiento: '1990-01-01' })
    .expect(400);
  const otro = await request(app)
    .post('/api/auth/registro')
    .send({ ...registro, email: 'perfil-otro@example.com', username: 'perfil-otro' })
    .expect(201);
  await request(app).patch('/api/yo').set(autorizado()).send({ username: 'perfil-otro' }).expect(409);
  await request(app)
    .patch('/api/yo')
    .set(autorizado())
    .send({ email: ' NUEVO@EXAMPLE.COM ', username: 'NuevoUser', apodo: 'Vino' })
    .expect(200)
    .expect(({ body }) => {
      assert.equal(body.email, 'nuevo@example.com');
      assert.equal(body.username, 'nuevouser');
      assert.equal(body.apodo, 'Vino');
    });
  await request(app)
    .patch('/api/yo')
    .set(autorizado())
    .send({ email: 'perfil@example.com', username: 'perfil', apodo: null })
    .expect(200);
  await request(app).delete('/api/yo').set(autorizado()).expect(204);
  await request(app)
    .delete('/api/yo')
    .set({ Authorization: `Bearer ${otro.body.token}` })
    .expect(204);
});
test('login verifica contraseña; datos privados requieren sesión', async () => {
  await request(app).get('/api/cava').expect(401);
  await request(app)
    .post('/api/auth/login')
    .send({ identificador: registro.email, password: 'incorrecta' })
    .expect(401);
  await request(app)
    .post('/api/auth/login')
    .send({ identificador: registro.email, password: registro.password })
    .expect(200);
  const r = await request(app)
    .post('/api/auth/registro')
    .send({ ...registro, email: 'otro@example.com', username: 'otro' })
    .expect(201);
  otroToken = r.body.token;
});
test('login acepta email o username sin distinguir mayúsculas', async () => {
  const cuenta = await request(app)
    .post('/api/auth/registro')
    .send({ ...registro, email: 'login-doble@example.com', username: 'loginDoble' })
    .expect(201);
  for (const identificador of ['LOGIN-DOBLE@EXAMPLE.COM', 'LoginDoble']) {
    const r = await request(app)
      .post('/api/auth/login')
      .send({ identificador, password: registro.password })
      .expect(200);
    assert.equal(r.body.usuario.id, cuenta.body.usuario.id);
  }
  await request(app)
    .post('/api/auth/logout')
    .set({ Authorization: `Bearer ${cuenta.body.token}` })
    .expect(204);
  await db.usuario.delete({ where: { id: cuenta.body.usuario.id } });
});
test('cava permite repetidos y atributos vacíos; XOR y propiedad también en SQLite', async () => {
  const vino = await db.vino.findFirstOrThrow();
  for (let i = 0; i < 2; i++)
    await request(app)
      .post('/api/cava')
      .set(auth())
      .send({ vinoId: vino.id, anada: 2021 })
      .expect(201);
  const cava = (await request(app).get('/api/cava').set(auth()).expect(200)).body;
  assert.equal(cava.length, 2);
  assert.equal(cava[0].valoracion, null);
  await request(app).post('/api/cava').set(auth()).send({}).expect(400);
  await assert.rejects(db.vinoEnCava.create({ data: { usuarioId } }));
  const manual = await db.vinoFueraDeCatalogo.create({ data: { usuarioId, nombre: 'Privado' } });
  await assert.rejects(
    db.vinoEnCava.create({ data: { usuarioId, vinoId: vino.id, vinoManualId: manual.id } }),
  );
  const otro = await db.usuario.findUniqueOrThrow({ where: { username: 'otro' } });
  await assert.rejects(
    db.vinoEnCava.create({ data: { usuarioId: otro.id, vinoManualId: manual.id } }),
  );
});
test('la añada máxima se calcula en cada pedido, no al arrancar el servidor', async (t) => {
  const vino = await db.vino.findFirstOrThrow();
  // Simula que el servidor sigue encendido años después de arrancar.
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2040-06-01T15:00:00Z') });
  const sesion = await request(app)
    .post('/api/auth/login')
    .send({ identificador: registro.email, password: registro.password })
    .expect(200);
  const conSesion = { Authorization: `Bearer ${sesion.body.token}` };
  await request(app).post('/api/cava').set(conSesion).send({ vinoId: vino.id, anada: 2041 }).expect(201);
  await request(app).post('/api/cava').set(conSesion).send({ vinoId: vino.id, anada: 2042 }).expect(400);
  await db.vinoEnCava.deleteMany({ where: { usuarioId, anada: 2041 } });
});
test('carga manual atómica y privada; editar/deletar cava respeta propietario', async () => {
  const antes = await db.vinoFueraDeCatalogo.count();
  await request(app)
    .post('/api/cava/manual')
    .set(auth())
    .send({ nombre: 'Privado', valoracion: 7 })
    .expect(400);
  assert.equal(await db.vinoFueraDeCatalogo.count(), antes);
  const r = await request(app)
    .post('/api/cava/manual')
    .set(auth())
    .send({ nombre: 'Mi vino', bodegaNombre: 'Sin catálogo', nota: 'Personal' })
    .expect(201);
  await request(app)
    .patch(`/api/cava/${r.body.id}`)
    .set({ Authorization: `Bearer ${otroToken}` })
    .send({ nota: 'ajena' })
    .expect(404);
  await request(app)
    .post('/api/cava')
    .set({ Authorization: `Bearer ${otroToken}` })
    .send({ vinoManualId: r.body.vinoManualId })
    .expect(404);
  await request(app)
    .patch(`/api/vinos-manuales/${r.body.vinoManualId}`)
    .set(auth())
    .send({ nombre: 'Corregido' })
    .expect(200);
  await request(app).delete(`/api/cava/${r.body.id}`).set(auth()).expect(204);
});
test('favorito idempotente y reseña única editable, promedio propio separado', async () => {
  for (let i = 0; i < 2; i++)
    await request(app).put('/api/favoritos/catena-zapata').set(auth()).expect(200);
  assert.equal((await request(app).get('/api/favoritos').set(auth())).body.length, 1);
  await request(app)
    .put('/api/bodegas/catena-zapata/mi-resena')
    .set(auth())
    .send({ valoracion: 5 })
    .expect(200);
  await request(app)
    .put('/api/bodegas/catena-zapata/mi-resena')
    .set(auth())
    .send({ valoracion: 4, comentario: 'Cambio' })
    .expect(200);
  const b = (await request(app).get('/api/bodegas/catena-zapata')).body;
  const catena = await db.bodega.findUniqueOrThrow({ where: { id: 'catena-zapata' } });
  // El rating de demostración sale de la base y no se mezcla con las reseñas de WineWay.
  assert.equal(b.rating, catena.ratingDemostracion);
  assert.equal(b.ratingWineWay, 4);
  assert.equal(b.cantidadResenas, 1);
});
test('rutas se crean completas, rechazan horarios, solapamientos y quedan atómicas', async () => {
  for (const visitas of [
    [],
    [{ ...visita, inicio: '2030-01-07T12:31:00Z' }],
    [visita, visita],
    [{ ...visita, inicio: '2030-01-08T12:30:00Z' }],
  ]) {
    await request(app)
      .post('/api/rutas')
      .set(auth())
      .send({ ...rutaBody, visitas })
      .expect(400);
  }
  assert.equal(await db.ruta.count(), 0);
  const r = await request(app).post('/api/rutas').set(auth()).send(rutaBody).expect(201);
  assert.equal(r.body.cantidadPersonas, 3);
  assert.equal(r.body.visitas.length, 1);
  await request(app)
    .get(`/api/rutas/${r.body.id}`)
    .set({ Authorization: `Bearer ${otroToken}` })
    .expect(404);
  await request(app)
    .patch(`/api/rutas/${r.body.id}`)
    .set(auth())
    .send({ fechaInicio: '2030-01-08' })
    .expect(400);
  await request(app)
    .delete(`/api/rutas/${r.body.id}/visitas/${r.body.visitas[0].id}`)
    .set(auth())
    .expect(409);
  assert.equal(await db.visita.count(), 1);
});
test('planificador propone visitas desde SQLite y guarda el itinerario generado', async () => {
  const body = { nombre: 'Ruta automática', fechaInicio: '2030-01-07', cantidadDias: 1,
    cantidadPersonas: 2, presupuestoPersonaCentavos: 20000000, cantidadVisitas: 2,
    cantidadAlmuerzos: 1, imprescindibles: ['catena-zapata'] };
  await request(app).post('/api/rutas/generar').send(body).expect(401);
  const respuesta = await request(app).post('/api/rutas/generar').set(auth()).send(body).expect(201);
  assert.ok(respuesta.body.visitas.length >= 1);
  assert.ok(respuesta.body.visitas.length <= 2);
  assert.ok(respuesta.body.costoPersonaCentavos <= body.presupuestoPersonaCentavos);
  assert.equal(respuesta.body.costoGrupoCentavos, respuesta.body.costoPersonaCentavos * 2);
  assert.equal(respuesta.body.parametros.generacion.cumpleImprescindibles, false);
  assert.ok(respuesta.body.parametros.generacion.noIncluidas.some((b: { bodegaId: string }) => b.bodegaId === 'catena-zapata'));
  assert.deepEqual(respuesta.body.parametros.favoritas, ['catena-zapata']);
  assert.equal(respuesta.body.parametros.generacion.metodo, 'VORAZ');
  assert.equal(respuesta.body.parametros.cantidadAlmuerzos, 1);
  assert.equal(respuesta.body.parametros.generacion.cantidadAlmuerzosIncluida, 1);
  const guardadas = await db.ruta.count();
  await request(app).post('/api/rutas/generar').set(auth()).send({ ...body, presupuestoPersonaCentavos: 0 }).expect(422);
  assert.equal(await db.ruta.count(), guardadas);
  const priorizada = await request(app).post('/api/rutas/generar').set(auth())
    .send({ ...body, imprescindibles: ['zuccardi'] }).expect(201);
  assert.ok(priorizada.body.visitas.some((v: { bodegaId: string }) => v.bodegaId === 'zuccardi'));
  assert.deepEqual(priorizada.body.parametros.imprescindibles, ['zuccardi']);
  assert.equal(await db.bodegaFavorita.count({ where: { usuarioId, bodegaId: 'zuccardi' } }), 0);
  await request(app).delete(`/api/rutas/${priorizada.body.id}`).set(auth()).expect(204);
  await request(app).post('/api/rutas/generar').set(auth()).send({ ...body, imprescindibles: ['no-existe'] }).expect(400);
  await request(app).post('/api/rutas/generar').set(auth()).send({ ...body, desdeMin: 1080, hastaMin: 600 }).expect(400);
  for (const cantidadAlmuerzos of [-1, 1.5, 2])
    await request(app).post('/api/rutas/generar').set(auth()).send({ ...body, cantidadAlmuerzos }).expect(400);
  await request(app).post('/api/rutas/generar').set(auth())
    .send({ ...body, cantidadDias: 3, cantidadVisitas: 1, cantidadAlmuerzos: 2 }).expect(400);
  await request(app).delete(`/api/rutas/${respuesta.body.id}`).set(auth()).expect(204);
});
test('la selección usa reseñas WineWay antes del rating de demostración', async () => {
  const originales = await db.bodega.findMany({ select: { id: true, ratingDemostracion: true } });
  const otro = await db.usuario.findUniqueOrThrow({ where: { username: 'otro' } });
  const anterior = await db.resenaBodega.findUnique({ where: { usuarioId_bodegaId: { usuarioId: otro.id, bodegaId: 'chandon' } } });
  let rutaId: string | undefined;
  try {
    await db.bodega.updateMany({ data: { ratingDemostracion: 1 } });
    await request(app).put('/api/bodegas/chandon/mi-resena').set({ Authorization: `Bearer ${otroToken}` }).send({ valoracion: 5 }).expect(200);
    const r = await request(app).post('/api/rutas/generar').set({ Authorization: `Bearer ${otroToken}` })
      .send({ nombre: 'Por puntuación', fechaInicio: '2030-01-07', cantidadDias: 1,
        cantidadPersonas: 1, cantidadVisitas: 1, presupuestoPersonaCentavos: 20000000, cantidadAlmuerzos: 0 }).expect(201);
    rutaId = r.body.id;
    assert.equal(r.body.visitas[0].bodegaId, 'chandon');
  } finally {
    for (const b of originales) await db.bodega.update({ where: { id: b.id }, data: { ratingDemostracion: b.ratingDemostracion } });
    if (anterior) await db.resenaBodega.update({ where: { id: anterior.id }, data: { valoracion: anterior.valoracion, comentario: anterior.comentario } });
    else await db.resenaBodega.deleteMany({ where: { usuarioId: otro.id, bodegaId: 'chandon' } });
    if (rutaId) await db.ruta.delete({ where: { id: rutaId } });
  }
});
test('visitas se agregan, reprograman y eliminan sin dejar rutas vacías', async () => {
  const ruta = await db.ruta.findFirstOrThrow();
  let r = await request(app)
    .post(`/api/rutas/${ruta.id}/visitas`)
    .set(auth())
    .send({ ...visita, inicio: '2030-01-07T15:30:00Z' })
    .expect(201);
  assert.equal(r.body.visitas.length, 2);
  const nueva = r.body.visitas.find(
    (v: { inicio: string }) => v.inicio === '2030-01-07T15:30:00.000Z',
  );
  await request(app)
    .patch(`/api/rutas/${ruta.id}/visitas/${nueva.id}`)
    .set(auth())
    .send({ inicio: visita.inicio })
    .expect(400);
  r = await request(app)
    .patch(`/api/rutas/${ruta.id}/visitas/${nueva.id}`)
    .set(auth())
    .send({ inicio: '2030-01-07T18:00:00Z' })
    .expect(200);
  assert.equal(r.body.visitas[1].inicio, '2030-01-07T18:00:00.000Z');
  await request(app).delete(`/api/rutas/${ruta.id}/visitas/${nueva.id}`).set(auth()).expect(204);
});
test('flexible exige terminar dentro de la franja; histórico derivado', async () => {
  const base = {
    ...rutaBody,
    fechaInicio: '2030-01-12',
    // Almuerzo de Andeluna: franja 12:00–18:00 y 150 min, por lo que el último inicio admitido es 15:30.
    visitas: [{ experienciaId: 'andeluna-almuerzo', inicio: '2030-01-12T18:30:00Z' }],
  };
  const r = await request(app).post('/api/rutas').set(auth()).send(base).expect(201);
  await request(app)
    .post('/api/rutas')
    .set(auth())
    .send({ ...base, visitas: [{ ...base.visitas[0], inicio: '2030-01-12T18:31:00Z' }] })
    .expect(400);
  await request(app).delete(`/api/rutas/${r.body.id}`).set(auth()).expect(204);
  const historica = await request(app)
    .post('/api/rutas')
    .set(auth())
    .send({
      ...rutaBody,
      fechaInicio: '2020-01-06',
      visitas: [{ ...visita, inicio: '2020-01-06T12:30:00Z' }],
    })
    .expect(201);
  assert.equal(historica.body.estado, 'HISTORICA');
  await request(app).delete(`/api/rutas/${historica.body.id}`).set(auth()).expect(204);
});
test('precios actuales, duración conservada e inactividad no destruyen rutas', async () => {
  const ruta = await db.ruta.findFirstOrThrow({ include: { visitas: true } });
  const duracion = ruta.visitas[0].duracionMin;
  await db.experiencia.update({
    where: { id: visita.experienciaId },
    data: { precioCentavos: 1200000, duracionMin: 180, activa: false },
  });
  const r = await request(app).get(`/api/rutas/${ruta.id}`).set(auth()).expect(200);
  assert.equal(r.body.costoGrupoCentavos, 3600000);
  assert.equal(r.body.visitas[0].duracionMin, duracion);
  assert.equal(r.body.visitas[0].advertenciaInactiva, true);
  await request(app)
    .patch(`/api/rutas/${ruta.id}`)
    .set(auth())
    .send({ nombre: 'Renombrada' })
    .expect(200);
  await request(app).post('/api/rutas').set(auth()).send(rutaBody).expect(400);
  await request(app).delete(`/api/rutas/${ruta.id}`).set(auth()).expect(204);
});
test('sesiones vencidas o revocadas no autorizan', async () => {
  const r = await request(app)
    .post('/api/auth/login')
    .send({ identificador: registro.email, password: registro.password })
    .expect(200);
  await request(app)
    .post('/api/auth/logout')
    .set({ Authorization: `Bearer ${r.body.token}` })
    .expect(204);
  await request(app)
    .get('/api/yo')
    .set({ Authorization: `Bearer ${r.body.token}` })
    .expect(401);
  await db.sesion.updateMany({ where: { usuarioId }, data: { venceEn: new Date(0) } });
  await request(app).get('/api/yo').set(auth()).expect(401);
  token = (
    await request(app)
      .post('/api/auth/login')
      .send({ identificador: registro.email, password: registro.password })
  ).body.token;
});
test('mis reseñas exige sesión y aísla las cuentas', async () => {
  await request(app).get('/api/mis-resenas').expect(401);
  await request(app).put('/api/bodegas/catena-zapata/mi-resena').set(auth())
    .send({ valoracion: 4, comentario: 'Mi experiencia' }).expect(200);
  const res = await request(app).get('/api/mis-resenas').set(auth()).expect(200);
  assert.ok(res.body.some((r: { bodega: { id: string }; comentario: string }) => r.bodega.id === 'catena-zapata' && r.comentario === 'Mi experiencia'));
  const otras = await request(app).get('/api/mis-resenas').set({ Authorization: `Bearer ${otroToken}` }).expect(200);
  assert.ok(otras.body.every((r: { comentario: string }) => r.comentario !== 'Mi experiencia'));
  assert.equal(res.body[0].usuarioId, undefined);
});

test('borrar cuenta elimina datos privados/reseñas, conserva catálogo', async () => {
  const catalogo = await db.bodega.count();
  await request(app).delete('/api/yo').set(auth()).expect(204);
  const where = { usuarioId };
  const cantidades = await Promise.all([
    db.sesion.count({ where }),
    db.vinoEnCava.count({ where }),
    db.vinoFueraDeCatalogo.count({ where }),
    db.bodegaFavorita.count({ where }),
    db.resenaBodega.count({ where }),
    db.ruta.count({ where }),
  ]);
  assert.ok(cantidades.every((cantidad) => cantidad === 0));
  assert.equal(await db.bodega.count(), catalogo);
  assert.equal((await request(app).get('/api/bodegas/catena-zapata')).body.ratingWineWay, null);
});
