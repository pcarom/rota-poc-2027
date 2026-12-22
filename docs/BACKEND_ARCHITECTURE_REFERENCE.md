# Referencia de Arquitectura del Backend

Este documento resume el backend NestJS actual ahora que la implementación en Python ha sido retirada.

## Forma del Sistema

- `backend/src/main.ts` arranca una aplicación Nest basada en Fastify, aplica `/api/v1` como prefijo global, habilita CORS y registra la validación.
- `backend/src/app.module.ts` compone los módulos de config, database, holidays, rota y health.
- TypeORM es la capa de persistencia para MySQL 8.4 en producción y `sql.js` en pruebas.
- La planificación y la clasificación de festivos permanecen en servicios de dominio puros para mantener la capa HTTP delgada.

## Flujo de Solicitudes

1. Un controlador recibe la solicitud HTTP y valida los DTOs de entrada con el `ValidationPipe` global.
2. El servicio relevante carga festivos/config y ejecuta la lógica de planificación cuando es necesario.
3. TypeORM persiste `rotas`, `rota_doctors`, `rota_assignments` y `holidays` en caché.
4. `RotaResponseMapper` reconstruye la forma de respuesta de la API, incluyendo estadísticas y vistas de rota filtradas.
5. `RotaExportService` (`src/rota/rota-export.service.ts`) recibe las `RotaResponse` que devuelve `RotaService.getByYear` y genera con `exceljs` el libro de Excel (`buildWorkbook`; la guardia AC cubierta por un AP sale en la columna AC como «{nombre} (AP)» y como «Guardia AC» en «Días AP» y «Horarios»); no accede a la base de datos ni recalcula estadísticas. El controlador devuelve el resultado como `StreamableFile`.

## Módulos

- `src/config/` expone la configuración de la aplicación como `CITY`.
- `src/database/` gestiona la configuración de TypeORM y las migraciones.
- `src/common/period.ts` define el periodo de un cuadrante, del 1 de febrero de `year` al 31 de enero de `year + 1` (`PERIOD_START_MONTH`, `periodBounds`, `periodOf`, `isInPeriod`, `periodLabel`): `year` en `/rota`, en las respuestas y en `rotas.year` es el año de inicio, y los mensajes lo citan como «periodo 2027-2028».
- `src/holidays/` obtiene los festivos españoles por año natural, los filtra por ciudad/región y los almacena en caché; `getPeriodHolidays` junta los de un periodo (los de `year` desde el 1 de febrero y los de `year + 1` hasta el 31 de enero) y `classifyPeriod` clasifica sus días.
- `src/scheduling/` contiene el algoritmo de rota y el cálculo de estadísticas. `src/scheduling/single-wheel.ts` implementa el único método de asignación, la rueda única (`assignSingleWheel`, con la opción `vacationGuardiaGap` del grupo AC: el AC de vacaciones en el puntero deja un hueco que cubre un AP con el papel `guardia_ac` en el cuadrante AP; `ShiftRole` es `'guardia' | 'refuerzo' | 'guardia_ac'` y `rota_assignments.role` (`varchar(20)`) no necesita migración; `wheels` y `balanced` están retiradas y ya no hay selector de método). `src/scheduling/vacations.ts` define las vacaciones (`VacationRange`, `VacationDays`, `normaliseVacations`, `vacationDaysForPeriod`, `isOnVacation`), que las ruedas y `planAcRefuerzos` tratan como restricción dura. `src/scheduling/shift-config.ts` define la configuración de horarios por equipo (`ShiftConfig`: de 0 a 3 guardias AC, guardias AP y refuerzos por categoría de día, cada uno con su horario; `DEFAULT_SHIFT_CONFIG`, `dayCategory`, `shiftFromRange` y `normaliseShiftConfig`, que convierte al leer la forma antigua) de la que `dayShifts` (`shifts.ts`), única fuente de los turnos de cada día, toma los turnos desde el periodo 2027-2028 (`usesShifts2027` decide por periodo: enero de 2027 aún es del 2026-2027).
- `src/rota/` gestiona la generación, recuperación, sustitución, exportación a Excel, entidades y mapeo de respuestas.
- `src/teams/` gestiona los equipos (entidad `TeamEntity`, CRUD y lista de médicos, con las vacaciones de cada uno; `TeamsService.doctorsOf` la lee al generar y al validar altas y sustituciones manuales). `TeamsService.resolveTeamId` traduce el `team_id` opcional de las rutas `/rota` (por defecto, el equipo principal) y `team-id.pipe.ts` valida el parámetro con mensajes en español.
- `src/health/` proporciona el endpoint de liveness `/health`.

## Superficie de API

- `GET /health`
- `GET /api/v1/config`
- `GET /api/v1/holidays/:year` — lista todos los festivos del año (API + manuales + los especiales de sanidad, con `special: true`)
- `POST /api/v1/holidays/:year` — marca una fecha como festivo manual
- `DELETE /api/v1/holidays/:year/:date` — desmarca un festivo manual (solo si `source = 'manual'` y no es especial)
- `GET /api/v1/teams` · `POST /api/v1/teams` · `PATCH /api/v1/teams/:teamId` · `PUT /api/v1/teams/:teamId/doctors` · `PUT /api/v1/teams/:teamId/shift-config` · `DELETE /api/v1/teams/:teamId`
- `POST /api/v1/rota/generate` — genera AC y AP a la vez (`{ year, ac_pool, ap_pool, team_id? }` → `[AC, AP]`; un `strategy` enviado se ignora). Todas las rutas `/rota` admiten `?team_id=` (por defecto, el equipo principal)
- `GET /api/v1/rota/:year/:rotaType`
- `GET /api/v1/rota/:year` (las dos consultas aseguran antes los festivos de `year` y `year + 1`)
- `GET /api/v1/rota/:year/export`
- `DELETE /api/v1/rota/:year`
- `PATCH /api/v1/rota/:year/:rotaType/replace`
- `POST /api/v1/rota/:year/:rotaType/add` (en las dos, una fecha fuera del periodo de `year` responde 400 «La fecha {fecha} está fuera del periodo del cuadrante ({etiqueta}).»)

En las rutas `/rota`, `year` es el año de inicio del periodo; en `/holidays/:year`, el año natural.

## Modelo de Datos

- `teams`: equipos con nombre único, su lista de médicos (`doctors` JSON con `rota_type` y `vacations`: periodos ISO `{ start, end }` normalizados, `[]` si no hay; sin tabla ni migración propias) y su configuración de horarios (`shift_config` JSON, la `ShiftConfig` de `scheduling/shift-config.ts`; un equipo que no la ha vuelto a guardar conserva la forma antigua, que se convierte al leerla).
- `rotas`: una rota persistida por `(equipo, año de inicio del periodo, tipo_rota)` más la instantánea del grupo original (`pool`), guardada en el orden con que se generó el cuadrante (el de la petición, que es el que muestra la interfaz al generar); el periodo siguiente lo lee para situar el arranque de sus ruedas (quien trabajó el 31 de enero descansa el 1 de febrero).
- `rota_doctors`: miembros del grupo normalizados para una rota.
- `rota_assignments`: una fila por asignación. Un día con varias guardias o refuerzos tiene varias filas por fecha, cada una con distinto `doctor_id`, en el orden en que se eligió a cada médico. Cada fila guarda su propio horario (`shift_start`, `shift_end`, `duration_hours`): hasta el periodo 2026-2027 el del régimen histórico (guardia igual en AC y AP; refuerzo de 7h o 12h) y desde el 2027-2028 el de su plaza en la `ShiftConfig` del equipo (`dayShifts`, `scheduling/shifts.ts`).
- `holidays`: filas de festivos en caché indexadas por `(año natural, ciudad, fecha)`. Contiene una columna `source ('api' | 'manual')` para distinguir los festivos obtenidos de la API externa de los creados por el usuario.

Restricciones importantes:

- `rotas(team_id, year, rota_type)` es único (`year`, año de inicio del periodo).
- `teams(name)` es único. Al borrar un equipo se borran sus rotas, médicos y asignaciones.
- `rota_doctors(rota_id, doctor_id)` es único.
- `rota_assignments(rota_id, fecha, doctor_id)` es único.
- Las filas hijas se eliminan en cascada al borrar una rota.

## Forma de las Pruebas

- `backend/test/unit/assignment.spec.ts` cubre las reglas de generación de rota e invariantes.
- `backend/test/unit/holidays.spec.ts` cubre el comportamiento de filtrado y caché de festivos, `classifyPeriod` y `getPeriodHolidays`.
- `backend/test/unit/shifts.spec.ts` cubre las categorías de día, `dayShifts`, `refuerzoShiftToAdd` y la conversión de la configuración antigua.
- `backend/test/unit/period.spec.ts` cubre `period.ts` (límites, `periodOf` en el 31 de enero y el 1 de febrero, etiqueta).
- `backend/test/e2e/app.e2e-spec.ts` cubre el contrato HTTP contra una base de datos `sql.js` en memoria.
- `backend/test/e2e/teams.e2e-spec.ts` cubre los equipos: CRUD, validación en español, aislamiento de los cuadrantes por equipo y la persistencia y validación de las vacaciones y de la configuración de horarios.
- `backend/test/e2e/shift-config.e2e-spec.ts` cubre los cuadrantes con varios turnos por papel y día: generación, adición y sustitución manuales, Excel y equipos con la configuración antigua.
- `backend/test/unit/vacations.spec.ts` cubre la normalización de periodos y `vacationDaysForPeriod`; las vacaciones en las ruedas y en la generación están en `single-wheel.spec.ts` y `assignment.spec.ts`, junto con el modo hueco y la cobertura AP (`describe('generateRotas: guardia AC cubierta por AP')`), la continuación en `continuation.spec.ts` y la edición manual y el Excel en `app.e2e-spec.ts` y `rota-export.e2e-spec.ts`.

## Notas Operativas

- Producción y Docker usan migraciones MySQL mediante `npm run migration:run` o `npm run migration:run:dist`.
- La respuesta de la API preserva el formato de turno nocturno con `+1` sólo cuando el turno realmente cruza medianoche (`formatShiftEnd`). Los refuerzos (que deben acabar el mismo día) se devuelven sin sufijo `+1`; las guardias sí pueden llevar `+1`, según su horario.
- El backend no expone Swagger actualmente; el contrato estable está documentado en código y pruebas.
