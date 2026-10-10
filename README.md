# oci-a1-retry

Lambda en AWS que reintenta cada 5 minutos crear una instancia `VM.Standard.A1.Flex` en Oracle Cloud (Always Free) cuando la región responde `Out of host capacity`.

## Cómo funciona

- EventBridge dispara la Lambda cada 5 minutos.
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

## Seguridad

- La llave privada de Oracle y el `cloud-init` quedan en SSM como `SecureString`.
- `terraform.tfvars`, `secretos/` y el estado de Terraform no deben subirse a Git.
- Se recomienda un usuario de Oracle dedicado con permisos mínimos para esta llave.
