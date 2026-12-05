/** Reglas puras compartidas por validación HTTP y planificación. */
export const ZONA_HORARIA = 'America/Argentina/Mendoza';
export function fechaCalendario(valor: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(valor) &&
    !Number.isNaN(Date.parse(valor)) &&
    new Date(valor).toISOString().slice(0, 10) === valor
  );
}
export function esMayorDeEdad(nacimiento: string, hoy: string): boolean {
  if (!fechaCalendario(nacimiento) || !fechaCalendario(hoy)) return false;
  const limite = `${Number(hoy.slice(0, 4)) - 18}${hoy.slice(4)}`;
  return nacimiento <= limite;
}
export function fechaLocal(fecha: Date, zona = ZONA_HORARIA): string {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: zona,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(fecha);
  const parte = (tipo: string) => partes.find((p) => p.type === tipo)!.value;
  return `${parte('year')}-${parte('month')}-${parte('day')}`;
}
export function minutosLocales(fecha: Date, zona = ZONA_HORARIA): number {
  const partes = new Intl.DateTimeFormat('en-GB', {
    timeZone: zona,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(fecha);
  return (
    Number(partes.find((p) => p.type === 'hour')!.value) * 60 +
    Number(partes.find((p) => p.type === 'minute')!.value)
  );
}
/**
 * Instante UTC en que el reloj de la zona marca `fecha` a los `minutos` del día.
 * El desfase sale de la base de zonas horarias (Intl), no de un "-03:00" fijo.
 */
export function instanteLocal(fecha: string, minutos = 0, zona = ZONA_HORARIA): Date {
  const [anio, mes, dia] = fecha.split('-').map(Number);
  const relojComoUtc = Date.UTC(anio, mes - 1, dia, 0, minutos);
  const desfase = (instante: number) => {
    const [a, m, d] = fechaLocal(new Date(instante), zona).split('-').map(Number);
    return Date.UTC(a, m - 1, d, 0, minutosLocales(new Date(instante), zona)) - instante;
  };
  const aproximado = relojComoUtc - desfase(relojComoUtc);
  // Segunda pasada: si la zona cambia de desfase ese día (horario de verano), usa el del instante real.
  return new Date(relojComoUtc - desfase(aproximado));
}
/** Día de la semana de una fecha de calendario: 1 = lunes … 7 = domingo, como los horarios. */
export function diaSemana(fecha: string): number {
  return new Date(`${fecha}T12:00:00Z`).getUTCDay() || 7;
}
/** Fecha de calendario `dias` días después de `fecha`. */
export function sumarDias(fecha: string, dias: number): string {
  const resultado = new Date(`${fecha}T12:00:00Z`);
  resultado.setUTCDate(resultado.getUTCDate() + dias);
  return resultado.toISOString().slice(0, 10);
}
/** Una añada puede ser, como mucho, del año que viene en Mendoza. Se evalúa en cada consulta. */
export function anioMaximoAnada(ahora = new Date()): number {
  return Number(fechaLocal(ahora).slice(0, 4)) + 1;
}
export function horarioAdmite(
  regla: { tipo: string; desde: number; hasta: number },
  inicio: number,
  duracion: number,
): boolean {
  if (inicio < 0 || inicio + duracion > 1440) return false;
  return regla.tipo === 'FIJO'
    ? inicio === regla.desde
    : regla.tipo === 'FLEXIBLE' && inicio >= regla.desde && inicio + duracion <= regla.hasta;
}
export function validarVisitas(
  visitas: { inicio: Date; duracionMin: number }[],
  fechaInicio: string,
  dias: number,
): void {
  if (!visitas.length) throw new Error('La ruta necesita al menos una visita.');
  const ultimaFecha = sumarDias(fechaInicio, dias);
  const ordenadas = [...visitas].sort((a, b) => a.inicio.getTime() - b.inicio.getTime());
  for (let i = 0; i < ordenadas.length; i++) {
    const v = ordenadas[i];
    const fecha = fechaLocal(v.inicio);
    if (fecha < fechaInicio || fecha >= ultimaFecha)
      throw new Error('La visita queda fuera del período de la ruta.');
    if (
      i &&
      ordenadas[i - 1].inicio.getTime() + ordenadas[i - 1].duracionMin * 60000 > v.inicio.getTime()
    )
      throw new Error('Hay visitas superpuestas.');
  }
}
export function totalesRuta(precios: number[], personas: number, presupuesto: number) {
  const costoPersonaCentavos = precios.reduce((a, b) => a + b, 0);
  return {
    costoPersonaCentavos,
    costoGrupoCentavos: costoPersonaCentavos * personas,
    presupuestoGrupoCentavos: presupuesto * personas,
  };
}
