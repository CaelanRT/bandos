const { execFileSync } = require('node:child_process');
const { createDecipheriv } = require('node:crypto');

function decrypt(buf, key) {
  const cipher = createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
  cipher.setAuthTag(buf.subarray(12, 28));
  return JSON.parse(Buffer.concat([cipher.update(buf.subarray(28)), cipher.final()]).toString('utf8'));
}

function readVerificationToken(email) {
  const hex = execFileSync('psql', [
    '-h', process.env.DB_HOST,
    '-p', process.env.DB_PORT || '5432',
    '-U', process.env.DB_USERNAME,
    '-d', process.env.DB_NAME,
    '-v', 'ON_ERROR_STOP=1',
    '-v', `email=${email}`,
    '-At',
  ], {
    env: { ...process.env, PGPASSWORD: process.env.DB_PASSWORD },
    input: "SELECT encode(encrypted_security_payload, 'hex') FROM email_outbox WHERE security_purpose = 'registration_verification' AND security_recipient_address = :'email' AND encrypted_security_payload IS NOT NULL ORDER BY notification_id DESC LIMIT 1;\n",
    encoding: 'utf8',
  }).trim();
  if (!hex) throw new Error(`No verification outbox row found for ${email}`);
  const payload = decrypt(Buffer.from(hex, 'hex'), Buffer.from(process.env.OUTBOX_ENCRYPTION_KEY, 'base64'));
  const token = payload.token || payload.request?.text?.match(/[?&]token=([^\s&]+)/)?.[1];
  if (!token) throw new Error(`Verification token missing in outbox payload for ${email}`);
  return token;
}

if (require.main === module) {
  process.stdout.write(readVerificationToken(process.argv[2]));
}

module.exports = { readVerificationToken };
