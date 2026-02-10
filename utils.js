const axios = require("axios");
const https = require("https");

const httpClient = axios.create({
  timeout: 15000,
  httpsAgent: new https.Agent({ keepAlive: true }),
});

const RETRYABLE_CODES = new Set([
  "ECONNRESET",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "ECONNABORTED",
]);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function postWithRetry(url, body, config, options = {}) {
  const { retries = 1, retryDelayMs = 300 } = options;
  let attempt = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      return await httpClient.post(url, body, config);
    } catch (err) {
      attempt += 1;
      const code = err?.code;
      if (attempt > retries || !RETRYABLE_CODES.has(code)) {
        throw err;
      }
      await sleep(retryDelayMs * attempt);
    }
  }
}

function annotateAxiosError(err, context) {
  if (!err || !err.isAxiosError) {
    return err;
  }
  err.upstream = context?.upstream;
  err.endpoint = context?.endpoint;
  err.requestMeta = {
    method: context?.method,
    timeout: context?.timeout,
  };
  return err;
}



async function extractReceipt({ image_url, empresa }) {
  const response = await axios.post(
    "https://functions.eva-agent.com/v1/extract",
    {
      image_url,
      account_holder_destination: empresa,
    },
    {
      headers: {
        "Content-Type": "application/json",
        "x-api-key": "oAC63PEDG86MgXMi3TSbTM",
      },
      timeout: 15000,
    }
  );

  return response.data;
}


function getDomain(empresa) {
    let dominio;
    let token_mikrowisp;
    let prefijoEmpresa;
    if (empresa.includes("Rimtel")) {
        dominio = "https://portal.rimtel.net.ec";
        token_mikrowisp = process.env.token_mikrowisp_rimtel;
        prefijoEmpresa = "RIMTEL";
    } else if (empresa.includes("Turbonet")) {
        dominio = "https://portal.maxitel.ec";
        token_mikrowisp = process.env.token_mikrowisp_maxitel;
        prefijoEmpresa = "TURBONET";
    }
    return { dominio, token_mikrowisp, prefijoEmpresa };
}


function getCurrentDate() {
    const date = new Date();
    let day = date.getDate();
    let month = date.getMonth() + 1;
    let year = date.getFullYear();
    let currentDate = `${year}${month}${day}`;
    return currentDate;
}


async function obtener_facturas(dominio,estado, idCliente, token_mikrowisp) {
    let url = `${dominio}/api/v1/GetInvoices`;
    let body = { "token": token_mikrowisp, "estado": estado, "idcliente": idCliente }
    let config = {
        headers: {
            'Content-Type': 'application/json;charset=UTF-8'
        },
        timeout: 15000
    }
    try {
        let resultado = await postWithRetry(url, body, config, { retries: 2, retryDelayMs: 400 });
        return resultado;
    } catch (err) {
        throw annotateAxiosError(err, {
            upstream: "mikrowisp",
            endpoint: url,
            method: "POST",
            timeout: config.timeout,
        });
    }
}


async function pagar_factura(dominio, num_factura, num_comprobante, pasarela, valor, token_mikrowisp) {
    let url = `${dominio}/api/v1/PaidInvoice`;
    let fecha = getCurrentDate();
    let body = {
        "token": token_mikrowisp,
        "idfactura": num_factura,
        "pasarela": pasarela,
        "cantidad": valor,
        "idtransaccion": num_comprobante
    }
    let config = {
        headers: {
            'Content-Type': 'application/json'
        },
        timeout: 15000
    }
    try {
        let resultado = await postWithRetry(url, body, config, { retries: 2, retryDelayMs: 400 });
        return resultado;
    } catch (err) {
        throw annotateAxiosError(err, {
            upstream: "mikrowisp",
            endpoint: url,
            method: "POST",
            timeout: config.timeout,
        });
    }
}


async function pagar_facturas(dominio, id_cliente, controlCliente, pasarela, valorCliente, token_mikrowisp) {
    try {
        let result = await obtener_facturas(dominio, 1, id_cliente, token_mikrowisp);
        let indicador_pago_procesado = false
        let indicador_terminar_loop = false
        let contador = 0
        let valor_recibo = parseFloat(valorCliente)
        if (isNaN(valor_recibo)) {
            console.log(`Pagos procesados: ${contador}`)
            //await sendFlow_manychat(subscriber_id, flow_ns_denegado);
            return ({ "estado": "error", "mensaje": "El valor del recibo no es valido" });
        }
        else if (isNaN(controlCliente)) {
            console.log(`Pagos procesados: ${contador}`)
            //await sendFlow_manychat(subscriber_id, flow_ns_denegado);
            return ({ "estado": "error", "mensaje": "El número de control no es valido" });
        }
        else {
            let facturas = result.data.facturas.reverse()
            let num_comprobante = controlCliente
            for (let index in facturas) {
                if (indicador_terminar_loop) {
                    break;
                }
                let factura = facturas[index]
                let num_factura = factura.id
                let valor_factura = parseFloat(factura.total)
                console.log("Valor factura: ", valor_factura)
                console.log("Valor recibo: ", valor_recibo)
                if (valor_factura <= valor_recibo) {
                    let valor_recibo_tmp = valor_recibo
                    if (facturas[parseInt(index) + 1] != undefined && facturas[parseInt(index) + 1].total <= (valor_recibo - valor_factura)) {
                        console.log("Hay mas facturas adelante")
                        valor_recibo = valor_factura
                    } else {
                        console.log("No hay mas facturas adelante")
                    }
                    if (contador == 0) {
                        let pagar_factura_response = await pagar_factura(dominio, num_factura, num_comprobante, pasarela, valor_recibo, token_mikrowisp);
                        if (pagar_factura_response.data.estado == "exito") {
                            valor_recibo = valor_recibo_tmp - valor_factura
                            contador += 1
                            indicador_pago_procesado = true
                            //await setCustomField(subscriber_id, field_id, num_factura)
                            //await sendFlow_manychat(subscriber_id, flow_ns_pago_parcial)
                        } else {
                            indicador_terminar_loop = true
                            return pagar_factura_response.data;
                        }
                    } else {
                        console.log("Contador diferente de cero")
                        let pagar_factura_response = await pagar_factura(dominio, num_factura, `${num_comprobante}(${num_factura})`, pasarela, valor_recibo, token_mikrowisp);
                        if (pagar_factura_response.data.estado == "exito") {
                            valor_recibo -= valor_factura
                            contador += 1
                            indicador_pago_procesado = true
                        } else {
                            indicador_terminar_loop = true
                            return pagar_factura_response.data;
                        }
                    }
                } else {
                    if (contador == 0) {
                        indicador_terminar_loop = true
                        let pagar_factura_response = await pagar_factura(dominio, num_factura, num_comprobante, pasarela, valor_recibo, token_mikrowisp);
                        return pagar_factura_response.data;
                    }
                }
            }
        }
        if (indicador_pago_procesado) {
            console.log(`Pagos procesados: ${contador}`)
            return ({ "estado": "exito", "mensaje": "Pagos registrados correctamente" });
        }
    } catch (e) {
        return (e);
    }
}


module.exports = {
  extractReceipt,
  getDomain,
  obtener_facturas,
  pagar_facturas,
  pagar_factura
};
