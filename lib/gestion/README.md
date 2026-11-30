# Kai Gestión

Comercial, Operaciones y Finanzas de Bonsight, con Dirección y Advisor. Se sirve en `gestion.bonsight.co`. El spec completo es «Kai Gestión — Instrucciones de construcción» v1.0.

## Frontera: separable al 100 %

Vive en este repo para reutilizar piezas, pero se tiene que poder sacar a su propio repo copiando carpetas:

- `app/gestion/**`: pantallas.
- `app/api/gestion/**`: API.
- `lib/gestion/**`: toda la lógica.
- `scripts/gestion/**`: migraciones, pruebas e importaciones.

**Regla:** desde esas carpetas solo se importa de `@/lib/gestion/...`. Lo que se reutiliza de afuera (crypto de contraseñas, correo por Gmail, etc.) entra únicamente por `lib/gestion/shared/*`. Para separar el repo, se reemplazan esos adaptadores y listo.

`node scripts/gestion/check-boundary.mjs` falla si alguien importa algo de afuera.

**Datos:** la base es Postgres propia (`GESTION_DATABASE_URL`). Nunca se usa el Redis de Kai como fuente de verdad. Los montos se guardan en centavos, como enteros.

## Decisiones (2026-11-27)

1. **Resultado del mes:** usa lo facturado (las facturas de Wave).
2. **Caja:** usa lo cobrado y lo pagado (los movimientos).
3. **Wave:** solo lectura de facturas y pagos registrados. Se sincroniza con el botón «Sincronizar» y, como mucho, con un cron semanal.
4. **Cobros:** un cobro es un movimiento `ingreso` con estado `cobrado`, ligado a su factura. Nunca se cuenta otra vez como ingreso.
5. **Provisiones:** las de obligaciones se calculan aparte. Entran al resultado, no a la caja.
6. **Diferencia de cambio:** cada factura y cada cobro guardan su TC a USD, y la diferencia se muestra como una línea propia.
7. **Cambios en mes cerrado:** si Wave cambia algo de un mes cerrado, se registra un `ajuste` en el mes abierto y se avisa.
8. **Usuarios:** solo Founder al inicio, pero los permisos se revisan siempre en el servidor.
