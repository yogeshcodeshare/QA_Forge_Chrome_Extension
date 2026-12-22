import { describe, expect, it } from 'vitest';
import sodium from 'libsodium-wrappers';
import { GitHubClient } from '../../src/core/github';
import { sealForGitHub } from '../../src/core/sealedBox';
import { fakeFetch, newState } from './fakeGitHub';

const open = async (sealed: string, pk: string, sk: string): Promise<string> => {
  await sodium.ready;
  const b = (s: string): Uint8Array => sodium.from_base64(s, sodium.base64_variants.ORIGINAL);
  return sodium.to_string(sodium.crypto_box_seal_open(b(sealed), b(pk), b(sk)));
};

describe('test account saved as GitHub secrets', () => {
  it('seals a value the way GitHub (libsodium) opens it', async () => {
    // Arrange
    await sodium.ready;
    const kp = sodium.crypto_box_keypair();
    const pk = sodium.to_base64(kp.publicKey, sodium.base64_variants.ORIGINAL);
    const sk = sodium.to_base64(kp.privateKey, sodium.base64_variants.ORIGINAL);
    // Act
    const sealed = sealForGitHub(pk, 'pässwörd-123!');
    // Assert
    expect(await open(sealed, pk, sk)).toBe('pässwörd-123!');
    expect(sealForGitHub(pk, 'same')).not.toBe(sealForGitHub(pk, 'same')); // a fresh key every time
  });

  it('putSecret sends only the sealed value, and the repo then lists the secret', async () => {
    // Arrange
    const state = newState({ 'README.md': '# demo' });
    const gh = new GitHubClient(state.token, fakeFetch(state));
    // Act
    await gh.putSecret('tester', 'Lego_QA_Forge', 'TEST_USER_PASSWORD', 'S3cret!');
    await gh.putSecret('tester', 'Lego_QA_Forge', 'TEST_USER_PASSWORD', 'S3cret!2'); // update: 204
    // Assert
    const repo = state.repos['tester/Lego_QA_Forge'];
    expect(await gh.listSecretNames('tester', 'Lego_QA_Forge')).toEqual(['TEST_USER_PASSWORD']);
    expect(repo.sealed!.TEST_USER_PASSWORD).not.toContain('S3cret');
    expect(await open(repo.sealed!.TEST_USER_PASSWORD, state.secretKey!.publicKey, state.secretKey!.secretKey)).toBe('S3cret!2');
  });

  it('a token without the secrets write permission gets a clear refusal', async () => {
    // Arrange
    const state = newState({ 'README.md': '# demo' });
    state.secretsReadOnly = true;
    const gh = new GitHubClient(state.token, fakeFetch(state));
    // Act
    const err = await gh.putSecret('tester', 'Lego_QA_Forge', 'TEST_USER_EMAIL', 'a@b.test').catch((e: { status: number }) => e);
    // Assert
    expect((err as { status: number }).status).toBe(403);
    expect(state.repos['tester/Lego_QA_Forge'].secrets ?? []).toEqual([]);
  });
});
