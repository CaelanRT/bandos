const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const request = require('./request.cjs');
const { readVerificationToken } = require('./verification-token.cjs');

const path = '/state/persistence.json';

(async () => {
  if (process.argv[2] === 'seed') {
    const body = {
      username: 'persistence_check',
      firstName: 'Persistence',
      lastName: 'Check',
      email: 'persistence@example.test',
      password: 'Disposable123!',
    };
    const registered = await request('/api/v1/auth/register', { method: 'POST', body });
    assert.equal(registered.status, 201, registered.text);
    const setCookie = registered.headers['set-cookie'][0];
    for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax']) assert(setCookie.includes(flag));
    let cookie = setCookie.split(';')[0];
    const regData = registered.json().data;
    assert.equal(regData.session.access, 'verification_required');

    const token = readVerificationToken(body.email);
    const confirmed = await request('/api/v1/auth/verification/confirm', {
      method: 'POST',
      cookie,
      body: { token },
    });
    assert.equal(confirmed.status, 200, confirmed.text);
    assert.equal(confirmed.json().data.session.access, 'full');
    if (confirmed.headers['set-cookie']?.[0]) {
      cookie = confirmed.headers['set-cookie'][0].split(';')[0];
    }

    const instrumentsRes = await request('/api/v1/instruments', { cookie });
    assert.equal(instrumentsRes.status, 200, instrumentsRes.text);
    const guitar = instrumentsRes.json().data.instruments.find(i => i.name === 'Guitar')
      || instrumentsRes.json().data.instruments[0];
    assert.ok(guitar, 'Expected at least one starter instrument');

    const bandRes = await request('/api/v1/bands', {
      method: 'POST',
      cookie,
      headers: { 'Idempotency-Key': randomUUID() },
      body: {
        name: 'Persistence band',
        instrumentation: [{ instrumentId: guitar.instrumentId, label: 'Guitar 1' }],
        leaderInstrumentIds: [guitar.instrumentId],
      },
    });
    assert.equal(bandRes.status, 201, bandRes.text);
    const band = bandRes.json().data.band;
    const slot = band.instrumentation[0];

    const date = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    const eventRes = await request(`/api/v1/bands/${band.bandId}/events`, {
      method: 'POST',
      cookie,
      headers: { 'Idempotency-Key': randomUUID() },
      body: {
        name: 'Persistence event',
        type: 'rehearsal',
        date,
        startTime: '18:00',
        endTime: '20:00',
        timezone: 'America/Toronto',
        location: 'Studio',
        hideFromUninvited: false,
        templateVersion: band.version,
        slots: [{
          clientKey: randomUUID(),
          templateSlotId: slot.slotId,
          instrumentId: slot.instrumentId,
          label: slot.label,
          userId: regData.user.user_id,
        }],
      },
    });
    assert.equal(eventRes.status, 201, eventRes.text);
    fs.writeFileSync(
      path,
      JSON.stringify({ cookie, bandId: band.bandId, eventId: eventRes.json().data.event.eventId, date }),
      { mode: 0o600 },
    );
  } else {
    const { cookie, bandId, eventId, date } = JSON.parse(fs.readFileSync(path));
    const me = await request('/api/v1/users/me', { cookie });
    assert.equal(me.status, 200, me.text);
    assert.equal(me.json().data.user.username, 'persistence_check');
    assert.equal(me.json().data.session.access, 'full');
    const band = await request(`/api/v1/bands/${bandId}`, { cookie });
    assert.equal(band.status, 200, band.text);
    assert.equal(band.json().data.band.currentUserRole, 'leader');
    assert.equal(band.json().data.band.instrumentation.length, 1);
    const event = await request(`/api/v1/bands/${bandId}/events/${eventId}`, { cookie });
    assert.equal(event.status, 200, event.text);
    assert.equal(event.json().data.event.timezone, 'America/Toronto');
    assert.equal(event.json().data.event.date, date);
    assert.equal(event.json().data.event.slots.length, 1);
  }
  console.log(`PASS persistence ${process.argv[2]}: real user, membership, event and signed session`);
})().catch(error => { console.error(error); process.exitCode = 1; });
