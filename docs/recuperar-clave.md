# Cómo recuperar o cambiar la clave de acceso

## Si recuerda su clave actual

1. Entre al panel y abra **Configuración** → **Mi cuenta** (al final de la página).
2. Escriba su clave actual y la clave nueva (mínimo 10 caracteres).
3. Pulse **Cambiar clave**.

Al guardarla, su sesión actual sigue abierta y se cierran automáticamente todas las sesiones que estuvieran abiertas en otros equipos o navegadores.

## Si olvidó su clave

Como el sistema no envía correos salientes, quien administra el equipo debe generar una clave temporal desde la consola:

```bash
npm run cuenta:clave -- correo@negocio.com
```

El comando:

- Genera una clave aleatoria de 16 caracteres.
- La guarda cifrada en la base de datos (nunca en texto plano ni en auditoría).
- Cierra todas las sesiones anteriores de esa cuenta.
- Muestra la clave **una sola vez** en pantalla.

Entregue esa clave por un canal seguro al dueño del negocio para que entre al panel y la cambie de inmediato desde **Configuración → Mi cuenta**.

## Clave del administrador (`PANEL_USUARIO`)

La cuenta de administrador definida por variables de entorno no tiene formulario de cambio en el panel: su clave se cambia actualizando `PANEL_CLAVE` en `.env.local` y reiniciando el servidor (al reiniciar con la nueva clave, las sesiones anteriores del administrador dejan de ser válidas).
