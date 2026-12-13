/**
 * G2: alerts. The project's workflow posts a summary after each GitHub run (scripts/qa-forge/notify.ts in the
 * template). The panel only shows which channels are set up (secret names, never values) and when alerts go out
 * (qa-forge.project.json "alerts.on"). Webhook URLs and passwords are typed into GitHub by the tester, never here.
 */
export type AlertOn = 'failures' | 'always' | 'never';

export interface Channel {
  name: string;
  secrets: string[];
  how: string;
  guide: string;
}

export const CHANNELS: Channel[] = [
  { name: 'Slack', secrets: ['SLACK_WEBHOOK_URL'], how: 'Slack → Apps → Incoming Webhooks → Add to a channel → copy the URL', guide: 'https://api.slack.com/messaging/webhooks' },
  { name: 'Microsoft Teams', secrets: ['TEAMS_WEBHOOK_URL'], how: 'Teams channel → ⋯ → Workflows → "Post to a channel when a webhook request is received" → copy the URL', guide: 'https://support.microsoft.com/office/create-incoming-webhooks-with-workflows-for-microsoft-teams-8ae491c7-0394-4861-ba59-055e33f75498' },
  { name: 'Discord', secrets: ['DISCORD_WEBHOOK_URL'], how: 'Channel settings → Integrations → Webhooks → New webhook → copy the URL', guide: 'https://support.discord.com/hc/en-us/articles/228383668' },
  { name: 'Telegram', secrets: ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'], how: 'Create a bot with @BotFather (token), add it to your group, then get the chat id', guide: 'https://core.telegram.org/bots/tutorial' },
  { name: 'E-mail', secrets: ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'ALERT_EMAIL_TO'], how: 'Your mail server, e.g. Gmail: smtp.gmail.com, port 465, your address and an app password', guide: 'https://support.google.com/accounts/answer/185833' },
];

export type ChannelState = { channel: Channel; state: 'on' | 'partly' | 'off'; missing: string[] };

/** Which channels are set up, from the repo's secret names (E-mail needs host + recipient; the rest are optional). */
export function channelStates(secretNames: string[]): ChannelState[] {
  return CHANNELS.map((channel) => {
    const required = channel.name === 'E-mail' ? ['SMTP_HOST', 'ALERT_EMAIL_TO'] : channel.secrets;
    const missing = required.filter((s) => !secretNames.includes(s));
    const any = channel.secrets.some((s) => secretNames.includes(s));
    return { channel, state: missing.length === 0 ? 'on' : any ? 'partly' : 'off', missing };
  });
}

export const ALERT_ON_LABEL: Record<AlertOn, string> = { failures: 'Only when something fails', always: 'After every run', never: 'Off' };

export function alertOnOf(m: { alerts?: { on?: string } } | null | undefined): AlertOn {
  const v = m?.alerts?.on;
  return v === 'always' || v === 'never' ? v : 'failures';
}
