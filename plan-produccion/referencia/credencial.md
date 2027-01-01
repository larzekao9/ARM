Clave del ARM de cada negocio (se calcula igual en los dos lados; nunca se guarda ni se envía):

    "arm_plt_" + hex( HMAC-SHA256( secreto, "arm-api:" + tenantId + ":" + version ) )

Ejemplo obligatorio en las pruebas de ambos sistemas:

    secreto  = secreto-de-prueba-de-32-caracteres!!
    tenantId = demo-1
    version  = 1
    clave    = arm_plt_1e32f3fc7d20631b55cf0a1b5e402805285fbc912b0727bdc326042871596834
