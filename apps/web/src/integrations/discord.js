export const discordIntegration = {
  id: "discord",
  name: "Discord",
  description: "Post messages to a Discord channel, no account to connect",
  icon: "discord",
  authType: "none",
  actions: [
    {
      id: "send_message",
      name: "Send Channel Message",
      description: "Posts a message to a Discord channel",
      fields: [
        {
          key: "webhookUrl",
          label: "Webhook URL",
          type: "string",
          required: true,
          placeholder: "https://discord.com/api/webhooks/...",
          description: "In Discord: channel Settings > Integrations > Webhooks > New Webhook > Copy Webhook URL. Anyone with this URL can post to the channel, so keep it private.",
        },
        {
          key: "text",
          label: "Message Text",
          type: "textarea",
          required: true,
          placeholder: "e.g. New sign-up: {{trigger.name}}",
          description: "Up to 2,000 characters",
        },
        {
          key: "username",
          label: "Sender Name",
          type: "pill_input",
          required: false,
          placeholder: "The webhook's own name, if left empty",
        },
      ],
    },
  ],
};
