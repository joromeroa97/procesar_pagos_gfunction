require("dotenv").config();

const express = require("express");
const utils = require("./utils.js");

const app = express();

app.use(express.json());

app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok" });
});

app.post("/payInvoices", async (req, res) => {
  const { image_url, empresa, id_cliente, user_id } = req.body || {};

  if (!image_url || !empresa || !id_cliente || !user_id) {
    return res.status(400).json({
      error: "Faltan campos obligatorios: image_url, empresa, id_cliente, user_id",
      required: ["image_url", "empresa", "id_cliente", "user_id"]
    });
  }

  try {
    const extractData = await utils.extractReceipt({ image_url, empresa });
    if (extractData.data.is_matched === false) {
      return res.status(400).json({
        error: "No se ha logrado identificar correctamente todos los campos necesarios en el comprobante",
      });
    }
    else {
      console.log("Datos extraídos del comprobante");
      const { dominio, token_mikrowisp, prefijoEmpresa } = utils.getDomain(empresa);
      if (!dominio || !token_mikrowisp || !prefijoEmpresa) {
        return res.status(400).json({
          error: "Empresa no soportada o token no configurado",
        });
      }
      else {
        let pasarela = `${prefijoEmpresa} ${extractData.data.date_transaction}-${extractData.data.document_number}-${user_id}-${extractData.info_voucher.type_voucher}`;
        //console.log(pasarela);
        const pagar_factura_response = await utils.pagar_facturas(
          dominio,
          id_cliente,
          extractData.data.document_number,
          pasarela,
          extractData.data.amount,
          token_mikrowisp);


        return res.status(200).json({ extractData, pagar_factura_response });
      }
    }

  } catch (error) {
    const status = error.response?.status || 502;
    const upstream = error.upstream || "unknown";
    const message =
      upstream === "mikrowisp"
        ? "No se pudo llamar a la API de Mikrowisp"
        : "No se pudo procesar la solicitud de pago";
    return res.status(status).json({
      error: message,
      upstream,
      status,
      data: error.response?.data ?? null,
      detail: error.message,
      endpoint: error.endpoint ?? null,
      code: error.code ?? null,
    });
  }
});

const port = process.env.PORT || 3000;
app.listen(port, () => {
  // eslint-disable-next-line no-console
  console.log(`Server running on port ${port}`);
});
