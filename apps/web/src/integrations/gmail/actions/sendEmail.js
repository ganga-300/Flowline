/**
 * Gmail Integration - Send Email Action Definition (Advanced)
 */

/** @type {import("../../types").ActionDefinition} */
export const sendEmailAction = {
  id: "send_email",
  name: "Send Email",
  description: "Send a new email message via your connected Gmail account",
  fields: [
    {
      key: "to",
      label: "To",
      type: "recipients",
      required: true,
      placeholder: "ana@example.com, sam@example.com",
      description: "One or more people. Press Enter or comma after each address, or paste a list.",
    },
    {
      key: "cc",
      label: "CC Recipients (Optional)",
      type: "recipients",
      placeholder: "Add people to copy",
      description: "Everyone who gets the email can see these addresses.",
    },
    {
      key: "bcc",
      label: "BCC Recipients (Optional)",
      type: "recipients",
      placeholder: "Add hidden recipients",
      description: "Hidden from everyone else. Use this to email many people who don't know each other.",
    },
    {
      key: "subject",
      label: "Subject",
      type: "text",
      required: true,
      placeholder: "Email subject line...",
      description: "Subject line of the email",
    },
    {
      key: "body",
      label: "Body",
      type: "textarea",
      required: true,
      placeholder: "Email body content...",
      description: "Body content of the email message. Supports HTML and variables.",
    },
  ],
};
