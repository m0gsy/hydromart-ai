import { describe, expect, it } from 'vitest';
import { waConfig } from './config';

const OK = {
  WA2_ENABLED: 'true',
  WA2_ACCESS_TOKEN: 'EAAG1234567890abcdefghijkl_-',
  WA2_APP_SECRET: 's3cr3t-app-secret-0000000000000000',
  WA2_VERIFY_TOKEN: 'verify-token-000000000000000000000',
  WA2_PHONE_NUMBER_ID: '123456789012345',
  WA2_WABA_ID: '987654321098765',
  WA2_GRAPH_VERSION: 'v21.0',
  WA2_LEGAL_ENTITY_ID: '00000000-0000-4000-8000-000000000001',
};
const NAMES = Object.keys(OK).filter((k) => k !== 'WA2_ENABLED');

describe('waConfig', () => {
  it('is off for a blank or false switch, whatever else is set', () => {
    for (const WA2_ENABLED of [undefined, '', 'false', '0', 'no']) expect(waConfig({ ...OK, WA2_ENABLED })).toEqual({ ready: false, enabled: false, missing: [] });
    expect(waConfig({})).toEqual({ ready: false, enabled: false, missing: [] });
  });
  it('is ready with the required keys and takes the defaults', () => {
    expect(waConfig(OK)).toEqual({
      ready: true,
      accessToken: OK.WA2_ACCESS_TOKEN,
      appSecrets: [OK.WA2_APP_SECRET],
      verifyToken: OK.WA2_VERIFY_TOKEN,
      phoneNumberId: OK.WA2_PHONE_NUMBER_ID,
      wabaId: OK.WA2_WABA_ID,
      graphVersion: 'v21.0',
      graphUrl: 'https://graph.facebook.com',
      legalEntityId: OK.WA2_LEGAL_ENTITY_ID,
      publicE164: null,
      peerMaxAgeSeconds: 180,
      hdForwardUrl: null,
    });
  });
  it.each(NAMES)('names %s when it is missing, and nothing else', (name) => {
    expect(waConfig({ ...OK, [name]: '' })).toEqual({ ready: false, enabled: true, missing: [name] });
  });
  it('names a malformed key by name, never by value', () => {
    const r = waConfig({ ...OK, WA2_APP_SECRET: 'short', WA2_GRAPH_VERSION: '21', WA2_LEGAL_ENTITY_ID: 'not-a-uuid' });
    expect(r).toEqual({ ready: false, enabled: true, missing: ['WA2_APP_SECRET', 'WA2_GRAPH_VERSION', 'WA2_LEGAL_ENTITY_ID'] });
    expect(JSON.stringify(r)).not.toContain('short');
  });
  it('takes the rotation secret, the age and the public number when given and valid', () => {
    const next = 'next-app-secret-00000000000000000';
    const r = waConfig({ ...OK, WA2_APP_SECRET_NEXT: next, WA2_PEER_MAX_AGE_SECONDS: '60', WA2_PUBLIC_E164: '+6281200000000' });
    expect(r).toMatchObject({ ready: true, appSecrets: [OK.WA2_APP_SECRET, next], peerMaxAgeSeconds: 60, publicE164: '+6281200000000' });
    expect(waConfig({ ...OK, WA2_APP_SECRET_NEXT: 'short' })).toMatchObject({ ready: false, missing: ['WA2_APP_SECRET_NEXT'] });
    expect(waConfig({ ...OK, WA2_PEER_MAX_AGE_SECONDS: 'abc' })).toMatchObject({ ready: true, peerMaxAgeSeconds: 180 });
    expect(waConfig({ ...OK, WA2_PEER_MAX_AGE_SECONDS: '-5' })).toMatchObject({ peerMaxAgeSeconds: 180 });
  });
  it('lets the Graph origin move only over https, or http outside production', () => {
    expect(waConfig({ ...OK, WA2_GRAPH_URL: 'https://graph.example.test/x' })).toMatchObject({ graphUrl: 'https://graph.example.test' });
    expect(waConfig({ ...OK, WA2_GRAPH_URL: 'http://mock:4000', NODE_ENV: 'test' })).toMatchObject({ graphUrl: 'http://mock:4000' });
    expect(waConfig({ ...OK, WA2_GRAPH_URL: 'http://mock:4000', NODE_ENV: 'production' })).toMatchObject({ ready: false, missing: ['WA2_GRAPH_URL'] });
    expect(waConfig({ ...OK, WA2_GRAPH_URL: 'nonsense' })).toMatchObject({ ready: false, missing: ['WA2_GRAPH_URL'] });
  });
  it('is switched on by 1 as well, and lowercases the entity id', () => {
    expect(waConfig({ ...OK, WA2_ENABLED: '1', WA2_LEGAL_ENTITY_ID: OK.WA2_LEGAL_ENTITY_ID.toUpperCase() })).toMatchObject({ ready: true, legalEntityId: OK.WA2_LEGAL_ENTITY_ID });
  });
  it('reads WA2_HD_FORWARD_URL: blank is off, https is the shared mode, anything else is not ready', () => {
    expect(waConfig(OK)).toMatchObject({ ready: true, hdForwardUrl: null });
    expect(waConfig({ ...OK, WA2_HD_FORWARD_URL: 'https://hd.example/crm/api/v1/whatsapp/webhook' })).toMatchObject({ ready: true, hdForwardUrl: 'https://hd.example/crm/api/v1/whatsapp/webhook' });
    for (const bad of ['http://hd.example/x', 'hd.example/x', '/relative', 'ftp://hd.example'])
      expect(waConfig({ ...OK, WA2_HD_FORWARD_URL: bad })).toMatchObject({ ready: false, missing: ['WA2_HD_FORWARD_URL'] });
  });
});
