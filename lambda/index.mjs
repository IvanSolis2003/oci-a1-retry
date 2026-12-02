import crypto from "node:crypto";
import { SSMClient, GetParameterCommand } from "@aws-sdk/client-ssm";
import { SNSClient, PublishCommand } from "@aws-sdk/client-sns";
import { EventBridgeClient, DisableRuleCommand } from "@aws-sdk/client-eventbridge";

const env = process.env;
const ssm = new SSMClient({});
const sns = new SNSClient({});
const events = new EventBridgeClient({});
const host = `iaas.${env.OCI_REGION}.oraclecloud.com`;

let cache;

async function leerSecretos() {
  if (cache) return cache;
  const [llave, userData] = await Promise.all(
    [env.SSM_LLAVE, env.SSM_USER_DATA].map(async (Name) => {
      const r = await ssm.send(new GetParameterCommand({ Name, WithDecryption: true }));
      return r.Parameter.Value;
    })
  );
  cache = { llave, userData };
  return cache;
}

async function ociRequest(method, pathAndQuery, body, llave) {
  const date = new Date().toUTCString();
  const keyId = `${env.OCI_TENANCY}/${env.OCI_USER}/${env.OCI_FINGERPRINT}`;
  const headers = { host, date };
  let firmados = ["(request-target)", "host", "date"];
  let payload;
  if (body !== undefined) {
    payload = JSON.stringify(body);
    headers["content-type"] = "application/json";
    headers["content-length"] = String(Buffer.byteLength(payload));
    headers["x-content-sha256"] = crypto.createHash("sha256").update(payload).digest("base64");
    firmados = [...firmados, "content-length", "content-type", "x-content-sha256"];
  }
  const cadena = firmados
    .map((h) => (h === "(request-target)" ? `(request-target): ${method.toLowerCase()} ${pathAndQuery}` : `${h}: ${headers[h]}`))
    .join("\n");
  const firma = crypto.createSign("RSA-SHA256").update(cadena).sign(llave, "base64");
  headers.authorization = `Signature version="1",keyId="${keyId}",algorithm="rsa-sha256",headers="${firmados.join(" ")}",signature="${firma}"`;
  const res = await fetch(`https://${host}${pathAndQuery}`, { method, headers, body: payload });
  const texto = await res.text();
  let json;
  try {
    json = JSON.parse(texto);
  } catch {
    json = { message: texto };
  }
  return { status: res.status, json };
}

async function avisar(asunto, mensaje) {
  await sns.send(new PublishCommand({ TopicArn: env.TOPIC_ARN, Subject: asunto, Message: mensaje }));
}

async function detenerReintentos() {
  await events.send(new DisableRuleCommand({ Name: env.RULE_NAME }));
}

async function asignarIp(instanceId, llave) {
  const compartimento = encodeURIComponent(env.OCI_COMPARTMENT);
  const adjuntos = await ociRequest("GET", `/20160918/vnicAttachments?compartmentId=${compartimento}&instanceId=${encodeURIComponent(instanceId)}`, undefined, llave);
  if (adjuntos.status !== 200) {
    throw new Error(`No se pudo listar las interfaces: ${adjuntos.status} ${JSON.stringify(adjuntos.json)}`);
  }
  const interfaz = adjuntos.json.find((a) => a.lifecycleState === "ATTACHED");
  if (!interfaz) return false;
  const privadas = await ociRequest("GET", `/20160918/privateIps?vnicId=${encodeURIComponent(interfaz.vnicId)}`, undefined, llave);
  if (privadas.status !== 200) {
    throw new Error(`No se pudo listar las IP privadas: ${privadas.status} ${JSON.stringify(privadas.json)}`);
  }
  const principal = privadas.json.find((i) => i.isPrimary);
  if (!principal) return false;
  const r = await ociRequest("PUT", `/20160918/publicIps/${env.OCI_PUBLIC_IP}`, { privateIpId: principal.id }, llave);
  if (r.status !== 200) {
    throw new Error(`No se pudo asignar la IP pública: ${r.status} ${JSON.stringify(r.json)}`);
  }
  return true;
}

export const handler = async () => {
  const { llave, userData } = await leerSecretos();

  const consulta = `/20160918/instances?compartmentId=${encodeURIComponent(env.OCI_COMPARTMENT)}&displayName=${encodeURIComponent(env.DISPLAY_NAME)}`;
  const existentes = await ociRequest("GET", consulta, undefined, llave);
  if (existentes.status === 200) {
    const vivas = existentes.json.filter((i) => i.lifecycleState !== "TERMINATED" && i.lifecycleState !== "TERMINATING");
    if (vivas.length > 0) {
      if (env.OCI_PUBLIC_IP && !(await asignarIp(vivas[0].id, llave))) {
        console.log("Instancia creada, esperando la red para asignar la IP");
        return { estado: "esperando-red", id: vivas[0].id };
      }
      await detenerReintentos();
      const forma = vivas[0].shapeConfig;
      const tamano = forma ? ` con ${forma.ocpus} OCPU y ${forma.memoryInGBs} GB` : "";
      await avisar("Oracle A1: instancia lista", `La instancia ${env.DISPLAY_NAME} existe${tamano} (${vivas[0].id}). Reintentos detenidos.`);
      return { estado: "lista", id: vivas[0].id };
    }
  } else {
    throw new Error(`No se pudo listar instancias: ${existentes.status} ${JSON.stringify(existentes.json)}`);
  }

  const tamanos = env.TAMANOS.split(",");
  const turno = Math.floor(Date.now() / (Number(env.INTERVALO_MINUTOS) * 60000));
  const tamano = tamanos[turno % tamanos.length];
  const [ocpus, memoryInGBs] = tamano.split("/").map(Number);

  for (const zona of env.OCI_AD.split(",")) {
    const detalles = {
      compartmentId: env.OCI_COMPARTMENT,
      availabilityDomain: zona,
      displayName: env.DISPLAY_NAME,
      shape: "VM.Standard.A1.Flex",
      shapeConfig: { ocpus, memoryInGBs },
      sourceDetails: { sourceType: "image", imageId: env.OCI_IMAGE, bootVolumeSizeInGBs: Number(env.DISK_GB) },
      createVnicDetails: { subnetId: env.OCI_SUBNET, assignPublicIp: !env.OCI_PUBLIC_IP },
      metadata: {
        ssh_authorized_keys: env.SSH_PUBLIC_KEY,
        user_data: Buffer.from(userData, "utf8").toString("base64"),
      },
    };

    const r = await ociRequest("POST", "/20160918/instances", detalles, llave);
    if (r.status === 200) {
      console.log(`Instancia creada: ${tamano} en ${zona}`);
      if (env.OCI_PUBLIC_IP) return { estado: "creada-sin-ip", id: r.json.id };
      await detenerReintentos();
      await avisar("Oracle A1: instancia creada", `Se creó ${env.DISPLAY_NAME} (${tamano}): ${r.json.id}. Reintentos detenidos.`);
      return { estado: "creada", id: r.json.id };
    }
    if (r.status === 429) {
      console.log("Oracle pidió reducir la frecuencia");
      return { estado: "limite-de-peticiones" };
    }
    if (!(r.status === 500 && /out of (host )?capacity/i.test(String(r.json.message || "")))) {
      throw new Error(`Error de Oracle ${r.status}: ${JSON.stringify(r.json)}`);
    }
    console.log(`Sin capacidad en Oracle: ${tamano} en ${zona}`);
  }
  return { estado: "sin-capacidad" };
};
