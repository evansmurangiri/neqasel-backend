<<<<<<< HEAD

const mongoose = require('mongoose');
const dns = require('node:dns');

// Use public DNS servers for MongoDB Atlas SRV lookups
dns.setServers(['8.8.8.8', '8.8.4.4']);
=======
const mongoose = require('mongoose');
>>>>>>> ca938767c1d93d31d4641313dea0282334e6cd5c

const connectDB = async () => {
  try {
    const conn = await mongoose.connect(process.env.MONGO_URI);
    console.log(`✅ MongoDB Connected: ${conn.connection.host}`);
  } catch (error) {
    console.error(`❌ MongoDB Error: ${error.message}`);
    process.exit(1);
  }
};

module.exports = connectDB;
