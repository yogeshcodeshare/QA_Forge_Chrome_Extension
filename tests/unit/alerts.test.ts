import { describe, expect, it } from 'vitest';
import { alertOnOf, channelStates } from '../../src/core/alerts';

describe('G2: alerts', () => {
  it('channels from the repo secret names: on, incomplete, off', () => {
    const s = channelStates(['SLACK_WEBHOOK_URL', 'TELEGRAM_BOT_TOKEN', 'SMTP_HOST', 'ALERT_EMAIL_TO', 'OTHER']);
    expect(s.map((x) => [x.channel.name, x.state, x.missing])).toEqual([
      ['Slack', 'on', []],
      ['Microsoft Teams', 'off', ['TEAMS_WEBHOOK_URL']],
      ['Discord', 'off', ['DISCORD_WEBHOOK_URL']],
      ['Telegram', 'partly', ['TELEGRAM_CHAT_ID']],
      ['E-mail', 'on', []], // port / user / password are optional (a local relay needs none)
    ]);
  });

  it('when: failures by default', () => {
    expect([alertOnOf(null), alertOnOf({}), alertOnOf({ alerts: { on: 'always' } }), alertOnOf({ alerts: { on: 'never' } }), alertOnOf({ alerts: { on: 'weird' } })]).toEqual(['failures', 'failures', 'always', 'never', 'failures']);
  });
});
