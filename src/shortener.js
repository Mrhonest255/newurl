const { customAlphabet } = require('nanoid');

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const DEFAULT_LENGTH = 7;
const nano = customAlphabet(ALPHABET, DEFAULT_LENGTH);

function generateCode() {
  return nano();
}

function isValidAlias(alias) {
  if (typeof alias !== 'string') return false;
  if (alias.length < 3 || alias.length > 32) return false;
  return /^[A-Za-z0-9_-]+$/.test(alias);
}

module.exports = { generateCode, isValidAlias, ALPHABET };
