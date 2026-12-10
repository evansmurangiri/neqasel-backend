<<<<<<< HEAD

const axios = require('axios');

const SANDBOX_URL = 'https://sandbox.safaricom.co.ke';
const PRODUCTION_URL = 'https://api.safaricom.co.ke';

const getBaseUrl = () => {
  const environment = (process.env.MPESA_ENV || 'sandbox').toLowerCase();

  if (environment === 'sandbox') return SANDBOX_URL;
  if (environment === 'production') return PRODUCTION_URL;

  throw new Error('Invalid MPESA_ENV. Use sandbox or production.');
};

const validateConfig = () => {
  const required = [
    'MPESA_CONSUMER_KEY',
    'MPESA_CONSUMER_SECRET',
    'MPESA_SHORTCODE',
    'MPESA_TILL_NUMBER',
    'MPESA_PASSKEY',
    'MPESA_CALLBACK_URL',
  ];

  const missing = required.filter(
    (key) => !process.env[key] || !process.env[key].trim()
  );

  if (missing.length) {
    throw new Error(`Missing M-Pesa configuration: ${missing.join(', ')}`);
  }

  if (!/^\d+$/.test(process.env.MPESA_SHORTCODE)) {
    throw new Error('MPESA_SHORTCODE must contain digits only.');
  }

  if (!/^\d+$/.test(process.env.MPESA_TILL_NUMBER)) {
    throw new Error('MPESA_TILL_NUMBER must contain digits only.');
  }

  let parsedUrl;

  try {
    parsedUrl = new URL(process.env.MPESA_CALLBACK_URL);
  } catch {
    throw new Error('MPESA_CALLBACK_URL must be a valid HTTPS URL.');
  }

  if (parsedUrl.protocol !== 'https:') {
    throw new Error('MPESA_CALLBACK_URL must use HTTPS.');
  }

  if (parsedUrl.hostname === 'localhost') {
    throw new Error('Safaricom cannot reach a localhost callback URL.');
  }
};

/**
 * Normalize Kenyan phone numbers to 254XXXXXXXXX.
 */
const normalizePhone = (phone) => {
  if (!phone) {
    throw new Error('Customer phone number is required.');
  }

  let formatted = String(phone).replace(/\D/g, '');

  if (formatted.startsWith('0')) {
    formatted = `254${formatted.slice(1)}`;
  } else if (
    (formatted.startsWith('7') || formatted.startsWith('1')) &&
    formatted.length === 9
  ) {
    formatted = `254${formatted}`;
  }

  if (!/^254[17]\d{8}$/.test(formatted)) {
    throw new Error(
      'Invalid Kenyan phone number. Use 07XXXXXXXX or 2547XXXXXXXX.'
    );
  }

  return formatted;
};

/**
 * Obtain Daraja OAuth access token.
 */
const getAccessToken = async () => {
  const baseUrl = getBaseUrl();

  try {
    console.log('Getting M-Pesa access token...');
=======
const axios = require('axios');

const BASE_URL =
  process.env.MPESA_ENV === 'production'
    ? 'https://api.safaricom.co.ke'
    : 'https://sandbox.safaricom.co.ke';

/**
 * =========================
 * ACCESS TOKEN
 * =========================
 */
const getAccessToken = async () => {
  try {
    console.log('🔐 Getting M-Pesa access token...');
>>>>>>> ca938767c1d93d31d4641313dea0282334e6cd5c

    const credentials = Buffer.from(
      `${process.env.MPESA_CONSUMER_KEY}:${process.env.MPESA_CONSUMER_SECRET}`
    ).toString('base64');

    const response = await axios.get(
<<<<<<< HEAD
      `${baseUrl}/oauth/v1/generate?grant_type=client_credentials`,
=======
      `${BASE_URL}/oauth/v1/generate?grant_type=client_credentials`,
>>>>>>> ca938767c1d93d31d4641313dea0282334e6cd5c
      {
        headers: {
          Authorization: `Basic ${credentials}`,
        },
        timeout: 15000,
      }
    );

<<<<<<< HEAD
    if (!response.data?.access_token) {
      throw new Error('Daraja did not return an access token.');
    }

    console.log('M-Pesa access token received.');

    return response.data.access_token;
  } catch (err) {
    console.error(
      'M-Pesa token error:',
      err.response?.data || err.message
    );

    throw new Error('Unable to obtain M-Pesa access token.');
=======
    console.log('✅ Access token received');

    return response.data.access_token;
  } catch (err) {
    console.log('❌ ACCESS TOKEN ERROR');

    if (err.response) {
      console.log('STATUS:', err.response.status);
      console.log('DATA:', err.response.data);
    } else {
      console.log('ERROR:', err.message);
    }

    throw new Error('FAILED TO GET MPESA ACCESS TOKEN');
>>>>>>> ca938767c1d93d31d4641313dea0282334e6cd5c
  }
};

/**
<<<<<<< HEAD
 * Daraja timestamp: YYYYMMDDHHmmss.
 */
const getTimestamp = () => {
  const now = new Date();

  return (
    now.getFullYear().toString() +
    String(now.getMonth() + 1).padStart(2, '0') +
    String(now.getDate()).padStart(2, '0') +
    String(now.getHours()).padStart(2, '0') +
    String(now.getMinutes()).padStart(2, '0') +
    String(now.getSeconds()).padStart(2, '0')
  );
};

/**
 * Generate password using the Store Number and its matching Passkey.
 */
const generatePassword = (timestamp) => {
  const rawPassword =
    `${process.env.MPESA_SHORTCODE}${process.env.MPESA_PASSKEY}${timestamp}`;

  return Buffer.from(rawPassword).toString('base64');
};

/**
 * Initiate M-Pesa Buy Goods STK Push.
 */
const stkPush = async ({ phone, amount, orderId, description }) => {
  console.log('\n===== M-PESA BUY GOODS STK PUSH START =====');

  try {
    validateConfig();

    const baseUrl = getBaseUrl();
    const formattedPhone = normalizePhone(phone);
    const numericAmount = Number(amount);

    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      throw new Error('Payment amount must be a positive number.');
    }

    if (!orderId) {
      throw new Error('Order ID is required.');
    }

    const roundedAmount = Math.round(numericAmount);

    if (roundedAmount < 1) {
      throw new Error('Payment amount must be at least KES 1.');
    }

    const storeNumber = process.env.MPESA_SHORTCODE.trim();
    const tillNumber = process.env.MPESA_TILL_NUMBER.trim();

    const timestamp = getTimestamp();
    const password = generatePassword(timestamp);
    const token = await getAccessToken();

    // Daraja AccountReference maximum: 12 characters.
    const reference =
      `NQ${String(orderId).replace(/[^a-zA-Z0-9]/g, '').slice(-10)}`;

    // Daraja TransactionDesc maximum: 13 characters.
    const transactionDescription = 'NeQasel';

    const callbackUrl = process.env.MPESA_CALLBACK_URL.trim();

    const payload = {
      BusinessShortCode: storeNumber,
      Password: password,
      Timestamp: timestamp,
      TransactionType: 'CustomerBuyGoodsOnline',
      Amount: roundedAmount,
      PartyA: formattedPhone,
      PartyB: tillNumber,
      PhoneNumber: formattedPhone,
      CallBackURL: callbackUrl,
      AccountReference: reference,
      TransactionDesc: transactionDescription,
    };

    console.log('Sending Buy Goods STK Push:', {
      environment: process.env.MPESA_ENV,
      storeNumber,
      tillNumber,
      transactionType: payload.TransactionType,
      phone: formattedPhone,
      amount: roundedAmount,
      callbackUrl,
      accountReference: reference,
    });

    const response = await axios.post(
      `${baseUrl}/mpesa/stkpush/v1/processrequest`,
=======
 * =========================
 * TIMESTAMP
 * =========================
 */
const getTimestamp = () => {
  const d = new Date();

  const timestamp =
    d.getFullYear() +
    String(d.getMonth() + 1).padStart(2, '0') +
    String(d.getDate()).padStart(2, '0') +
    String(d.getHours()).padStart(2, '0') +
    String(d.getMinutes()).padStart(2, '0') +
    String(d.getSeconds()).padStart(2, '0');

  return timestamp;
};

/**
 * =========================
 * PASSWORD
 * =========================
 */
const generatePassword = (timestamp) => {
  return Buffer.from(
    `${process.env.MPESA_SHORTCODE}${process.env.MPESA_PASSKEY}${timestamp}`
  ).toString('base64');
};

/**
 * =========================
 * STK PUSH (FIXED)
 * =========================
 */
const stkPush = async ({ phone, amount, orderId, description }) => {
  try {
    console.log('\n📩 ===== STK PUSH START =====');

    const token = await getAccessToken();
    const timestamp = getTimestamp();
    const password = generatePassword(timestamp);

    /**
     * ✅ FIXED: ALWAYS use production callback from env
     * (NO local split — this was breaking your Render deployment)
     */
    const callbackUrl = process.env.MPESA_CALLBACK_URL;

    if (!callbackUrl) {
      throw new Error('MPESA_CALLBACK_URL is not set in environment');
    }

    console.log('🌐 Callback URL:', callbackUrl);

    const payload = {
      BusinessShortCode: process.env.MPESA_SHORTCODE,
      Password: password,
      Timestamp: timestamp,
      TransactionType: 'CustomerPayBillOnline',
      Amount: Math.round(amount),
      PartyA: phone,
      PartyB: process.env.MPESA_SHORTCODE,
      PhoneNumber: phone,
      CallBackURL: callbackUrl,
      AccountReference: `ORDER-${orderId}`,
      TransactionDesc: description || 'Payment',
    };

    console.log('📦 STK Payload Ready');

    const response = await axios.post(
      `${BASE_URL}/mpesa/stkpush/v1/processrequest`,
>>>>>>> ca938767c1d93d31d4641313dea0282334e6cd5c
      payload,
      {
        headers: {
          Authorization: `Bearer ${token}`,
<<<<<<< HEAD
          'Content-Type': 'application/json',
        },
        timeout: 25000,
      }
    );

    const result = response.data;

    console.log('Daraja STK response:', result);

    if (!result || result.ResponseCode !== '0') {
      throw new Error(
        result?.ResponseDescription ||
        result?.errorMessage ||
        'Daraja rejected the STK Push request.'
      );
    }

    if (!result.CheckoutRequestID || !result.MerchantRequestID) {
      throw new Error('Daraja response is missing request identifiers.');
    }

    console.log('Buy Goods STK Push accepted by Daraja.');

    return result;
  } catch (err) {
    console.error(
      'M-Pesa Buy Goods STK Push failed:',
      err.response?.data || err.message
    );

    throw err;
  }
};

/**
 * Ask Safaricom for the result of an STK Push (used when the callback never arrives, e.g. a dropped
 * ngrok tunnel). Returns Daraja's JSON. While the customer is still deciding, Daraja answers with an
 * errorCode instead of a ResultCode: callers treat that as "still pending".
 */
const stkQuery = async (checkoutRequestId) => {
  validateConfig();

  const baseUrl = getBaseUrl();
  const token = await getAccessToken();
  const timestamp = getTimestamp();

  const payload = {
    BusinessShortCode: process.env.MPESA_SHORTCODE.trim(),
    Password: generatePassword(timestamp),
    Timestamp: timestamp,
    CheckoutRequestID: checkoutRequestId,
  };

  try {
    const response = await axios.post(`${baseUrl}/mpesa/stkpushquery/v1/query`, payload, {
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      timeout: 15000,
    });
    return response.data;
  } catch (err) {
    if (err.response?.data) return err.response.data; // Daraja uses HTTP 4xx/5xx for "still processing"
=======
        },
        timeout: 20000,
      }
    );

    console.log('📲 STK RESPONSE:', response.data);

    if (!response.data || response.data.ResponseCode !== '0') {
      throw new Error(
        response.data?.ResponseDescription || 'STK PUSH FAILED'
      );
    }

    console.log('✅ STK PUSH SUCCESS');

    return response.data;
  } catch (err) {
    console.log('\n❌ MPESA STK ERROR');

    if (err.response) {
      console.log('STATUS:', err.response.status);
      console.log('DATA:', err.response.data);
    } else {
      console.log('ERROR:', err.message);
    }

>>>>>>> ca938767c1d93d31d4641313dea0282334e6cd5c
    throw err;
  }
};

module.exports = {
  stkPush,
<<<<<<< HEAD
  stkQuery,
  getAccessToken,
  normalizePhone,
};
=======
};
>>>>>>> ca938767c1d93d31d4641313dea0282334e6cd5c
