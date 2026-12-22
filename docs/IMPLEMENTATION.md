# Guía de Implementación

## Estructura del Repositorio

```text
rota-poc/
├── backend/
│   ├── src/
│   │   ├── config/
│   │   ├── database/
│   │   ├── health/
│   │   ├── holidays/
│   │   ├── rota/
│   │   └── scheduling/
│   └── test/
├── frontend/
└── docs/
```

## Flujo de Trabajo del Backend

### Instalación y Ejecución

```bash
cd backend
npm install
cp .env.example .env   # misma configuración que el servicio backend de Docker
npm run migration:run
npm run start:dev
```

`backend/.env` lo leen la aplicación (`ConfigModule.forRoot`) y el CLI de migraciones (`src/database/data-source.ts`, con `process.loadEnvFile`). Las variables ya definidas en el entorno tienen prioridad.

### Ejecutar Pruebas

```bash
cd backend
npm test
npm run build
```

### Inicio en Producción

La imagen Docker compila TypeScript, ejecuta `npm run migration:run:dist` e inicia `node dist/src/main.js`.

## Convenciones del Backend

- Los controladores son pequeños y delegan en servicios
- Los DTOs definen los contratos de solicitud
- Las entidades representan únicamente filas persistidas
- La adaptación de la forma de respuesta pertenece a `RotaResponseMapper`
- Las reglas de planificación residen en `src/scheduling/`
- El comportamiento de obtención y caché de festivos reside en `src/holidays/`

## Base de Datos y Migraciones

- La configuración de TypeORM reside en `src/database/typeorm.config.ts`
- La fuente de datos de la CLI reside en `src/database/data-source.ts`
- MySQL 8.4 es la base de datos por defecto en tiempo de ejecución
- `sql.js` se usa únicamente para el aislamiento de pruebas
- `src/database/migration-helpers.ts` contiene los helpers idempotentes de las migraciones (`addColumnIfMissing`, `addUniqueIfMissing`, `dropIndexIfExists`, ...): MySQL no admite `IF NOT EXISTS` en el DDL de columnas ni de índices

Comandos de migración:

```bash
cd backend
npm run migration:show
npm run migration:run
npm run migration:revert
```

## Notas de Pruebas

- Las pruebas unitarias cubren la lógica de festivos y los invariantes de planificación
- Las pruebas E2E cubren el contrato HTTP público
- La aplicación de prueba usa la misma forma de bootstrap de Nest que en producción, con `sql.js` en lugar de MySQL
- Las llamadas a la API externa de festivos están simuladas (mocked) en las pruebas

## Expectativas del Frontend

El frontend espera:

- `/api/v1/teams` para el desplegable de equipos, `PUT /api/v1/teams/:id/doctors` para guardar la lista de médicos (lista inicial, alta manual, fichero subido o vacaciones de un profesional, que viajan en cada médico como `vacations`) y `PUT /api/v1/teams/:id/shift-config` para los horarios del equipo (botón «Horarios» del selector: `shift-config-dialog.component.ts` guarda el borrador, `shift-timeline-day.component.ts` pinta cada tipo de día y `core/utils/shift-timeline.ts` calcula duraciones, geometría, topes, validación y diferencias con lo habitual; «Importar de otro equipo…» copia al borrador el `shift_config` de otro equipo ya cargado, sin llamadas nuevas). Todas las llamadas de cuadrantes llevan `team_id` del equipo activo
- `/api/v1/config` para el banner de ciudad
- `/api/v1/rota/:year` para precargar los calendarios AC y AP juntos. En todas las rutas de cuadrantes `:year` es **el año en que empieza el periodo**: cada cuadrante va del 1 de febrero de Y al 31 de enero de Y+1 y la interfaz lo muestra como «Y-Y+1» (`core/utils/period.ts`: `periodBounds`, `periodOf`, `isInPeriod`, `periodLabel`)
- `/api/v1/rota/generate` para generar y persistir a la vez los cuadrantes AC y AP (`[AC, AP]`) con un único botón
- `/api/v1/rota/:year/:rotaType/replace` para devolver la rota actualizada tras la sustitución
- `DELETE /api/v1/rota/:year` para borrar los dos cuadrantes del periodo (botón «Borrar cuadrantes», con confirmación; tras el 204 `App` vacía el calendario y las estadísticas)
- `/api/v1/rota/:year/export` para descargar el libro de Excel del periodo (respuesta binaria; el cuerpo de los errores también llega como `Blob` y se decodifica en `App.onExportRota`)
- `/api/v1/rota/:year/:rotaType/add` para devolver la rota actualizada tras añadir un médico a una guardia
- `/api/v1/holidays/:year`, que **no** cambia de significado: `:year` es el año NATURAL. `HolidaysService.loadHolidays(periodo)` pide los años naturales Y e Y+1, los junta y los filtra al periodo (`allHolidayDates`, `manualHolidayDates` y `specialHolidayDates` son señales calculadas); marcar y desmarcar un día usa el año natural de la fecha (`Number(date.slice(0, 4))`), de modo que enero de Y+1 va a `/holidays/Y+1`

### Periodo en el frontend

- `App.selectedYear` (el `year` de la API) es el año de inicio del periodo; por defecto `periodOf(hoy)`. `App.selectedPeriodLabel` da su etiqueta y la usan las confirmaciones, las notificaciones y el nombre del Excel (`cuadrante-guardias-{equipo}-{etiqueta}.xlsx`).
- El selector «Periodo:» es un `<select>` de `CalendarComponent` con las opciones 2020-2021 a 2100-2101 (valor = año de inicio, salida `yearChange`).
- `CalendarComponent` recorre los meses por índice 0..11 del periodo (`monthIndex`: 0 = febrero de Y, 11 = enero de Y+1); los botones de mes anterior y siguiente se deshabilitan en los extremos. Parte del mes actual si cae dentro del periodo y, si no, de febrero, y vuelve a calcularlo al cambiar de periodo. `currentMonth` (mes natural 1-12, clave de `monthly_hours`) y `currentMonthYear` (año natural: Y+1 en enero) se derivan del índice; cada mes se titula con su año natural («Enero 2028») y `MonthViewComponent` recibe ese año natural. Cada cambio del mes se emite por `monthChange` para el panel de estadísticas.
- Vacaciones: `vacationDaysInPeriod(rangos, año)` (`core/utils/vacations.ts`) recorta a febrero–enero; `DoctorPoolService.setVacations` conserva los días que caen fuera del periodo; `VacationsDialogComponent` dibuja de febrero de Y a enero de Y+1 y, sin vacaciones, dice «Sin vacaciones en el periodo {etiqueta}.»; la insignia «N d» de la tarjeta y «Ausentes: …» se calculan por periodo.

## Restricciones Operativas Actuales

- Sin autenticación
- Una única ciudad configurada por instancia de backend
- Sin soporte de deshacer
- Sin Swagger/OpenAPI UI todavía
- Docker Compose es el flujo de trabajo principal local para el stack completo

## 4.4 Trazabilidad de Criterios de Aceptación

| Criterio | Pruebas |
|----------|---------|
| CA-3.1.1, CA-3.1.9, CA-3.1.14–3.1.16 | `backend/test/unit/assignment.spec.ts` (`generateRotas`, refuerzos del día, guardia AP y refuerzos), `backend/test/unit/shifts.spec.ts` (`dayShifts`, categorías de día), `backend/test/e2e/app.e2e-spec.ts` (generación conjunta, papeles, médico en los dos grupos, validación) |
| CA-3.1.23–3.1.25 | `backend/test/unit/assignment.spec.ts` (`describe('generateRotas: varios turnos por papel y día …')`, `describe('generateRotas: giro de la rueda de guardias elegido midiendo')`), `backend/test/unit/single-wheel.spec.ts` (`describe('Varias guardias al día')`, `describe('Resonancia de los refuerzos con varias plazas')`), `backend/test/unit/continuation.spec.ts` (días con varias guardias AC o ninguna), `backend/test/e2e/shift-config.e2e-spec.ts` (adición, sustitución, Excel y configuración antigua), `backend/test/e2e/teams.e2e-spec.ts` (validación de la configuración) |
| CA-3.1.17 | `backend/test/unit/holidays.spec.ts` (festivos especiales, caché antigua, borrado), `backend/test/e2e/app.e2e-spec.ts`, `backend/test/e2e/holidays-upsert.e2e-spec.ts` |
| CA-3.1.18, CA-3.1.19 | `backend/test/e2e/app.e2e-spec.ts` («método de asignación»: genera con `single-wheel`, ignora un `strategy` enviado, conserva `wheels` y `balanced` en cuadrantes antiguos), `backend/test/unit/single-wheel.spec.ts` (rueda única de guardias, ruedas de refuerzo, saltos con deuda, integración en `generateRotas`), `backend/test/unit/continuation.spec.ts` (`buildWheelContinuation`), `assignment.spec.ts` («generateRotas — orden del grupo», «Continuidad con el año anterior») y los `describe` de continuación del año anterior en `single-wheel.spec.ts` y `app.e2e-spec.ts` |
| CA-3.6.11 | `frontend/src/app/features/doctor-pool/doctor-pool.component.spec.ts` (sin selector, «Generado con» sólo para métodos retirados), `frontend/src/app/app.spec.ts` («método de asignación»), `frontend/src/app/core/services/rota.service.spec.ts` |
| CA-3.6.12 | `frontend/src/app/shared/notification.component.spec.ts` (avisos y errores sin cierre automático, cierre con ×, sin repetidos) |
| CA-3.6.2–3.6.4, CA-3.6.9, CA-3.6.10 | `frontend/src/app/app.spec.ts` (botón único, confirmación, notificaciones), `frontend/src/app/features/calendar/day-cell.component.spec.ts` (bloques AC/AP/REFUERZO, `(AC)`, festivo especial) |
| CA-3.7.4, CA-3.7.6 | `frontend/src/app/app.spec.ts` (`describe('reordenar profesionales en la lista')`; sustitución de la cobertura en la pestaña AP y día cubierto por AP en la pestaña AC), `frontend/src/app/core/services/doctor-pool.service.spec.ts` (`describe('moveDoctor')`), `frontend/src/app/features/doctor-pool/doctor-pool.component.spec.ts` (`describe('reordenar profesionales')`: `doctorMoved`), `frontend/src/app/shared/replace-doctor-dialog.component.spec.ts` (opción «guardia AC» con `acCover`) |
| CA-3.11.1–3.11.6 | `backend/test/e2e/teams.e2e-spec.ts`, `frontend/src/app/core/parsers/doctor-file.parser.spec.ts`, `frontend/src/app/core/services/teams.service.spec.ts`, `frontend/src/app/core/services/doctor-pool.service.spec.ts`, `frontend/src/app/features/doctor-pool/doctor-pool.component.spec.ts` (cargar lista), `frontend/src/app/app.spec.ts` (`describe('equipos')`) |
| CA-3.11.7 (interfaz) | `frontend/src/app/core/utils/shift-timeline.spec.ts`, `frontend/src/app/features/teams/shift-config-dialog.component.spec.ts`, `frontend/src/app/app.spec.ts` (`describe('equipos')`) |
| CA-3.12.1–3.12.9 | Backend: `backend/test/unit/vacations.spec.ts` (`normaliseVacations`, `vacationDaysForPeriod`, `isOnVacation`), `backend/test/unit/single-wheel.spec.ts` (vacaciones como restricción dura, salto sin deuda, también en el descanso blando, turnos sin cubrir), `backend/test/unit/assignment.spec.ts` (`generateRotas` con vacaciones, refuerzos AC, aviso de turnos sin cubrir, capacidad), `backend/test/e2e/teams.e2e-spec.ts` (`describe('vacaciones de los profesionales')`: persistencia, normalización, `vacations: []`, validación en español), `backend/test/e2e/app.e2e-spec.ts` (`describe('vacaciones de los profesionales')`: generar sin turnos en vacaciones, añadir y sustituir rechazados). Frontend: `frontend/src/app/core/utils/vacations.spec.ts` (`vacationDaysInPeriod`, `formatRange`, `mergeUploadedVacations`), `frontend/src/app/core/services/doctor-pool.service.spec.ts` (`setVacations`, `setDayVacations`, recorte de pools), `frontend/src/app/features/doctor-pool/vacations-dialog.component.spec.ts` (ficha «Vacaciones del profesional»), `frontend/src/app/features/doctor-pool/doctor-card.component.spec.ts` y `doctor-pool.component.spec.ts` (botón, insignia «N d», marca de conflicto), `frontend/src/app/features/calendar/day-cell.component.spec.ts`, `calendar.component.spec.ts` (ausentes, conflicto, sección «De vacaciones»), `frontend/src/app/shared/day-context-menu.component.spec.ts` y `day-vacations-dialog.component.spec.ts` (opción «Vacaciones…» y su diálogo), `frontend/src/app/app.spec.ts` (guardado, notificaciones, «Cargar lista» y vacaciones perdidas) |
| CA-3.12.10–3.12.16 | Backend: `backend/test/unit/single-wheel.spec.ts` (`describe('Hueco de la guardia AC por vacaciones (vacationGuardiaGap)')`), `backend/test/unit/assignment.spec.ts` (`describe('generateRotas: guardia AC cubierta por AP')`, más los casos de AP que cubre el grupo entero de AC en vacaciones, el aviso de turnos sin cubrir y la continuación de la cadencia AC), `backend/test/unit/continuation.spec.ts` (`describe('guardias AC cubiertas por AP')`), `backend/test/e2e/app.e2e-spec.ts` (estadísticas del AP, refuerzo AC en un día cubierto, sustitución por otro AP y rechazo de un AC) y `backend/test/e2e/rota-export.e2e-spec.ts` (`describe('guardia AC cubierta por AP')`). Frontend: `frontend/src/app/features/calendar/day-cell.component.spec.ts` (`describe('guardia AC cubierta por un profesional AP')`: bloque AC con «(AP)» y su `title`) y `frontend/src/app/app.spec.ts` (etiqueta «guardia AC» en la ficha de vacaciones; sustitución de la cobertura arrastrando en la pestaña AP) |
| CA-3.9.1 | `backend/test/e2e/rota-export.e2e-spec.ts` (contrato HTTP, hojas, filas, refuerzos y «(AC)», sustitución), `frontend/src/app/core/services/rota.service.spec.ts` (`exportRotas`), `frontend/src/app/app.spec.ts` (botón, descarga, errores en español) |
