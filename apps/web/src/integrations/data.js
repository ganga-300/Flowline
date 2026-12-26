export const dataIntegration = {
  id: "data",
  name: "Data by Flowline",
  description: "Look up values in a list and read values out of JSON",
  icon: "data",
  authType: "none",
  actions: [
    {
      id: "lookup",
      name: "Look Up a Value",
      description: "Swap one value for another, like a label for the right channel",
      fields: [
        {
          key: "value",
          label: "Value to Look Up",
          type: "pill_input",
          required: true,
          placeholder: "e.g. {{trigger.category}}",
        },
        {
          key: "table",
          label: "Lookup Table",
          type: "textarea",
          required: true,
          placeholder: "bug = #engineering\nbilling = #finance",
          description: "One per line: value = result. Capital letters don't matter.",
        },
        {
          key: "fallback",
          label: "When Nothing Matches",
          type: "pill_input",
          required: false,
          placeholder: "e.g. #general",
        },
      ],
    },
    {
      id: "json_value",
      name: "Read a Value from JSON",
      description: "Pick one value out of JSON text by its path",
      fields: [
        {
          key: "json",
          label: "JSON Text",
          type: "textarea",
          required: true,
          placeholder: "e.g. {{trigger.payload}}",
        },
        {
          key: "path",
          label: "Path",
          type: "string",
          required: true,
          placeholder: "e.g. customer.name or items.0.price",
        },
      ],
    },
  ],
};
