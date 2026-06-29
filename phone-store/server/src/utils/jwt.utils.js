const jwt = require('jsonwebtoken');
const crypto = require('crypto');


const ACCESS_SECRET = process.env.JWT_SECRET;
if (!ACCESS_SECRET) throw new Error('[JWT] JWT_SECRET chưa được cấu hình trong .env');

const generateAccessToken = (id) =>
  jwt.sign({ id }, ACCESS_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '1h' });

const REFRESH_SECRET = process.env.JWT_REFRESH_SECRET;
if (!REFRESH_SECRET) throw new Error('[JWT] JWT_REFRESH_SECRET chưa được cấu hình trong .env');

const generateRefreshToken = (id) =>
  jwt.sign({ id, jti: crypto.randomUUID() }, REFRESH_SECRET, { expiresIn: '30d' });

const verifyRefreshToken = (token) =>
  jwt.verify(token, REFRESH_SECRET);


const hashRefreshToken = (token) =>
  crypto.createHash('sha256').update(token).digest('hex');

module.exports = { generateAccessToken, generateRefreshToken, verifyRefreshToken, hashRefreshToken };
