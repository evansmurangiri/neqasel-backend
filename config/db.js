
const mongoose = require('mongoose');
const dns = require('node:dns');

// Only override DNS when asked to (e.g. a local network that cannot resolve
// Atlas SRV records). Hosting providers like Render resolve them fine.
// Example: MONGO_DNS_SERVERS=8.8.8.8,8.8.4.4
if (process.env.MONGO_DNS_SERVERS) {
  dns.setServers(
    process.env.MONGO_DNS_SERVERS.split(',').map((server) => server.trim()).filter(Boolean)
  );
}

const connectDB = async () => {
  try {
    if (!process.env.MONGO_URI) {
      throw new Error('MONGO_URI is missing from environment variables');
    }

    const conn = await mongoose.connect(process.env.MONGO_URI);

    console.log(`MongoDB Connected: ${conn.connection.host}`);

    return conn;
  } catch (error) {
    console.error(`MongoDB Error: ${error.message}`);
    throw error;
  }
};

module.exports = connectDB;
