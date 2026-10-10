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

export const handler = async () => {
  const { llave, userData } = await leerSecretos();

  const consulta = `/20160918/instances?compartmentId=${encodeURIComponent(env.OCI_COMPARTMENT)}&displayName=${encodeURIComponent(env.DISPLAY_NAME)}`;
  const existentes = await ociRequest("GET", consulta, undefined, llave);
  if (existentes.status === 200) {
    const vivas = existentes.json.filter((i) => i.lifecycleState !== "TERMINATED" && i.lifecycleState !== "TERMINATING");
    if (vivas.length > 0) {
      await detenerReintentos();
      await avisar("Oracle A1: la instancia ya existe", `Ya existe ${env.DISPLAY_NAME} (${vivas[0].id}). Reintentos detenidos.`);
      return { estado: "ya-existe", id: vivas[0].id };
    }
  } else {
    throw new Error(`No se pudo listar instancias: ${existentes.status} ${JSON.stringify(existentes.json)}`);
  }

  const detalles = {
    compartmentId: env.OCI_COMPARTMENT,
    availabilityDomain: env.OCI_AD,
    displayName: env.DISPLAY_NAME,
    shape: "VM.Standard.A1.Flex",
    shapeConfig: { ocpus: Number(env.OCPUS), memoryInGBs: Number(env.MEMORY_GB) },
    sourceDetails: { sourceType: "image", imageId: env.OCI_IMAGE, bootVolumeSizeInGBs: 100 },
    createVnicDetails: { subnetId: env.OCI_SUBNET, assignPublicIp: false },
    metadata: {
      ssh_authorized_keys: env.SSH_PUBLIC_KEY,
      user_data: Buffer.from(userData, "utf8").toString("base64"),
    },
  };

  const r = await ociRequest("POST", "/20160918/instances", detalles, llave);
  if (r.status === 200) {
    await detenerReintentos();
    await avisar("Oracle A1: instancia creada", `Se creó ${env.DISPLAY_NAME}: ${r.json.id}. Reintentos detenidos. Falta terraform import y apply para la IP reservada.`);
    return { estado: "creada", id: r.json.id };
  }
  const mensaje = String(r.json.message || "");
  if (r.status === 500 && /out of (host )?capacity/i.test(mensaje)) {
    console.log("Sin capacidad en Oracle");
    return { estado: "sin-capacidad" };
  }
  if (r.status === 429) {
    console.log("Oracle pidió reducir la frecuencia");
    return { estado: "limite-de-peticiones" };
  }
  throw new Error(`Error de Oracle ${r.status}: ${JSON.stringify(r.json)}`);
};
