/**
 * How this app introduces itself to shared services. Wikipedia and OpenStreetMap ask for a way to
 * reach whoever runs an app, such as a web address. That is the owner's to give, so it is a setting.
 */
export const userAgent = (contact = process.env['CONTACT']?.trim()): string =>
  `bike-loop-planner/0.1${contact ? ` (${contact})` : ''}`;
