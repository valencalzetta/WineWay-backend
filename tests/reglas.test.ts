import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  anioMaximoAnada,
  esMayorDeEdad,
  instanteLocal,
  fechaCalendario,
  horarioAdmite,
  validarVisitas,
  totalesRuta,
} from '../src/utils/reglas.js';

test('mayoría de edad exacta y fechas reales', () => {
  assert.equal(esMayorDeEdad('2008-10-22', '2026-10-22'), true);
  assert.equal(esMayorDeEdad('2008-10-23', '2026-10-22'), false);
  assert.equal(fechaCalendario('2026-02-30'), false);
  assert.equal(fechaCalendario('2024-02-29'), true);
});
test('horario fijo y flexible consideran toda la duración', () => {
  assert.equal(horarioAdmite({ tipo: 'FIJO', desde: 540, hasta: 540 }, 540, 90), true);
  assert.equal(horarioAdmite({ tipo: 'FIJO', desde: 540, hasta: 540 }, 541, 90), false);
  assert.equal(horarioAdmite({ tipo: 'FLEXIBLE', desde: 600, hasta: 1320 }, 1230, 90), true);
  assert.equal(horarioAdmite({ tipo: 'FLEXIBLE', desde: 600, hasta: 1320 }, 1231, 90), false);
});
test('rutas requieren visitas y rechazan solapamientos; permiten contiguas', () => {
  assert.throws(() => validarVisitas([], '2030-01-07', 1));
  const a = { inicio: new Date('2030-01-07T12:00:00Z'), duracionMin: 90 };
  assert.throws(() =>
    validarVisitas([a, { ...a, inicio: new Date('2030-01-07T13:00:00Z') }], '2030-01-07', 1),
  );
  assert.doesNotThrow(() =>
    validarVisitas([a, { ...a, inicio: new Date('2030-01-07T13:30:00Z') }], '2030-01-07', 1),
  );
  assert.throws(() => validarVisitas([a], '2030-01-08', 1));
});
test('dinero en centavos y presupuesto por persona para todo el viaje', () => {
  assert.deepEqual(totalesRuta([1000000, 250050], 3, 2000000), {
    costoPersonaCentavos: 1250050,
    costoGrupoCentavos: 3750150,
    presupuestoGrupoCentavos: 6000000,
  });
});
test('una hora local de Mendoza se convierte al instante UTC según la zona horaria', () => {
  assert.equal(instanteLocal('2030-01-07').toISOString(), '2030-01-07T03:00:00.000Z');
  assert.equal(instanteLocal('2030-01-07', 600).toISOString(), '2030-01-07T13:00:00.000Z');
  // El desfase sale de la zona (por defecto ZONA_HORARIA), no de un -03:00 escrito a mano:
  // Madrid cambia de UTC+1 en invierno a UTC+2 en verano.
  assert.equal(instanteLocal('2030-01-07', 600, 'Europe/Madrid').toISOString(), '2030-01-07T09:00:00.000Z');
  assert.equal(instanteLocal('2030-07-01', 600, 'Europe/Madrid').toISOString(), '2030-07-01T08:00:00.000Z');
});
test('la añada máxima es el año siguiente en Mendoza, según la fecha de la consulta', () => {
  assert.equal(anioMaximoAnada(new Date('2030-06-15T12:00:00Z')), 2031);
  // 31/12 a las 22:00 en Mendoza: en UTC ya es 2031, pero el año local sigue siendo 2030.
  assert.equal(anioMaximoAnada(new Date('2031-01-01T01:00:00Z')), 2031);
  assert.equal(anioMaximoAnada(new Date('2031-01-01T03:00:00Z')), 2032);
});
