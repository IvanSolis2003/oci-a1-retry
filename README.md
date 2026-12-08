# oci-a1-retry

Lambda en AWS que reintenta cada 15 minutos crear una instancia `VM.Standard.A1.Flex` en Oracle Cloud (Always Free) cuando la región responde `Out of host capacity`.

Oracle ofrece un servidor ARM gratuito que muchas veces no tiene cupo. En vez de insistir a mano, esta función lo intenta sola y avisa por correo cuando lo consigue.

## Tecnologías

| Parte | Tecnologías |
|---|---|
| Función | Node.js, sin dependencias |
| AWS | Lambda, EventBridge, SNS, SSM Parameter Store |
| Infraestructura | Terraform |
| Destino | API de Oracle Cloud, con firma de peticiones |

```mermaid
flowchart LR
    E[EventBridge cada 15 min] --> L[Lambda]
    P[(SSM: llave y cloud-init)] --> L
    L -->|crear instancia| O[Oracle Cloud]
    L -->|si lo consigue| S[Correo por SNS]
```

## Cómo funciona

- EventBridge dispara la Lambda cada `intervalo_minutos` (15 por defecto).
- En cada ejecución toma un tamaño de `tamanos` (formato `OCPU/GB`) y lo prueba en todas las zonas de `oci_availability_domain`, separadas por coma. La siguiente ejecución usa el tamaño siguiente.
- Con `oci_public_ip_ocid`, asigna esa IP reservada a la instancia antes de detener los reintentos. Sin ella, la instancia se crea con una IP pública efímera.
- La Lambda (Node.js, sin dependencias) firma las llamadas a la API de Oracle con la llave privada guardada en SSM Parameter Store.
- Si ya existe una instancia con el nombre configurado, o si logra crearla, desactiva su propia regla de EventBridge y avisa por correo con SNS.
- Si Oracle responde sin capacidad, no hace nada y vuelve a intentar en el próximo ciclo.

## Uso

1. Crear `terraform.tfvars` (no se sube a Git) con las variables de `variables.tf`.
2. Guardar el `cloud-init` renderizado en `secretos/user-data.yaml` (no se sube a Git).
3. Ejecutar:

   ```powershell
   terraform init
   terraform plan -out=tfplan
   terraform apply tfplan
   ```

4. Confirmar la suscripción de SNS desde el correo que llega.

## Cuando se crea la instancia

Importar la instancia en el proyecto de Terraform principal y agregar la IP pública reservada:

```powershell
terraform import oci_core_instance.n8n <OCID de la instancia>
terraform plan
```

## Varios despliegues

Cada workspace de Terraform crea sus propios recursos en AWS, con el nombre del workspace como sufijo.

```powershell
terraform workspace new <nombre>
terraform plan -var-file="<ruta>/reintento.tfvars" -out=tfplan-<nombre>
terraform apply tfplan-<nombre>
terraform workspace select default
```

Usar siempre `-var-file` fuera del workspace `default`, o se tomarán los datos de `terraform.tfvars`.

## Seguridad

- La llave privada de Oracle y el `cloud-init` quedan en SSM como `SecureString`.
- `terraform.tfvars`, `secretos/` y el estado de Terraform no deben subirse a Git.
- Se recomienda un usuario de Oracle dedicado con permisos mínimos para esta llave.
