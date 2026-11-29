# Historial de versiones

## v1.1.0 — 2026-11-28
- Nuevo módulo **Informes** (administración y ventas): filtros por periodo (este mes, mes anterior, 90 días, año, todo o fechas personalizadas) y por cliente.
  - Ventas: facturado, solicitudes, pendientes por facturar, facturado por mes y clientes con mayor facturación.
  - Taller: órdenes por etapa, atrasadas, costo de producción por mes y margen promedio.
  - Envíos: despachos, firmados y pendientes por mes.
  - Cartera (solo administrador): recaudo, pagos, antigüedad de la cartera y saldos.
- Botón **Excel**: descarga un archivo .xlsx con los datos filtrados en varias hojas (Resumen, Solicitudes, Ítems, Órdenes de trabajo, Envíos, Cuentas, Abonos), con filtros y formato de moneda y fecha.

## v1.0.0 — 2026-11-16
Primera versión independiente (antes funcionaba dentro de Claude).

- Solicitudes de compra y fabricación enlazadas a factura de Simple Invoice, con creación de cuenta por cobrar.
- Órdenes de trabajo: etapas, envío al grupo de WhatsApp, comanda imprimible, costo de producción y margen.
- Órdenes de envío con firma en el celular del conductor **o por enlace público para el cliente**.
- Cuentas por cobrar y por pagar con abonos, recurrencia, recordatorios y estado de cuenta.
- Inicio de sesión con Google, usuarios autorizados y roles (administrador, ventas, taller, despachos).
- App instalable (PWA) y uso sin conexión.
- Exportar e importar datos (JSON).
- Publicación automática desde GitHub a Firebase Hosting.
