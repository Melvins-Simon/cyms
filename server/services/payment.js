import axios from "axios";

// In-memory OAuth token cache
let tokenCache = { token: null, expiresAt: 0 };

class DarajaAuthError extends Error {
  constructor(message) {
    super(message);
    this.name = "DarajaAuthError";
    this.code = "DARAJA_AUTH_ERROR";
  }
}

export { DarajaAuthError };

async function getOAuthToken() {
  if (tokenCache.token && Date.now() < tokenCache.expiresAt) {
    return tokenCache.token;
  }

  const key = process.env.DARAJA_CONSUMER_KEY;
  const secret = process.env.DARAJA_CONSUMER_SECRET;
  const credentials = Buffer.from(`${key}:${secret}`).toString("base64");

  try {
    const res = await axios.get(
      "https://sandbox.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials",
      { headers: { Authorization: `Basic ${credentials}` } },
    );
    const { access_token, expires_in } = res.data;
    tokenCache = {
      token: access_token,
      expiresAt: Date.now() + (expires_in - 60) * 1000,
    };
    return access_token;
  } catch (err) {
    throw new DarajaAuthError(
      `Failed to get Daraja OAuth token: ${err.message}`,
    );
  }
}

export async function initiateStkPush(phone, amount, orderId) {
  const token = await getOAuthToken();
  const shortcode = process.env.DARAJA_SHORTCODE;
  const passkey = process.env.DARAJA_PASSKEY;
  const timestamp = new Date()
    .toISOString()
    .replace(/[^0-9]/g, "")
    .slice(0, 14);
  const password = Buffer.from(`${shortcode}${passkey}${timestamp}`).toString(
    "base64",
  );

  // Normalize phone: ensure it starts with 254
  const normalizedPhone = String(phone).replace(/^0/, "254").replace(/^\+/, "");

  const payload = {
    BusinessShortCode: shortcode,
    Password: password,
    Timestamp: timestamp,
    TransactionType: "CustomerPayBillOnline",
    Amount: Math.ceil(Number(amount)),
    PartyA: normalizedPhone,
    PartyB: shortcode,
    PhoneNumber: normalizedPhone,
    CallBackURL: process.env.DARAJA_STK_CALLBACK_URL,
    AccountReference: `CYMS-ORDER-${orderId}`,
    TransactionDesc: `Payment for CYMS Order ${orderId}`,
  };

  const res = await axios.post(
    "https://sandbox.safaricom.co.ke/mpesa/stkpush/v1/processrequest",
    payload,
    { headers: { Authorization: `Bearer ${token}` } },
  );

  return res.data; // { CheckoutRequestID, ResponseCode, ... }
}

export async function initiateB2C(phone, amount, orderId, occasion) {
  const token = await getOAuthToken();

  const normalizedPhone = String(phone).replace(/^0/, "254").replace(/^\+/, "");

  const payload = {
    InitiatorName: process.env.DARAJA_B2C_INITIATOR,
    SecurityCredential: process.env.DARAJA_B2C_SECURITY_CREDENTIAL,
    CommandID: "BusinessPayment",
    Amount: Math.ceil(Number(amount)),
    PartyA: process.env.DARAJA_SHORTCODE,
    PartyB: normalizedPhone,
    Remarks: occasion || `CYMS Order ${orderId} disbursement`,
    QueueTimeOutURL: process.env.DARAJA_B2C_CALLBACK_URL,
    ResultURL: process.env.DARAJA_B2C_CALLBACK_URL,
    Occasion: occasion || `Order ${orderId}`,
  };

  const res = await axios.post(
    "https://sandbox.safaricom.co.ke/mpesa/b2c/v1/paymentrequest",
    payload,
    { headers: { Authorization: `Bearer ${token}` } },
  );

  return res.data; // { ConversationID, OriginatorConversationID, ResponseCode, ... }
}
