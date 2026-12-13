/**
 * A record screen opened inside the daily report rather than from the menu.
 *
 * <p>The report already knows the site and the day, so the screen takes both from it and does
 * not offer to change them — a delivery booked from Tuesday's report is Tuesday's delivery at
 * that site, whatever site the rest of the app has selected. {@code onDone} is called once the
 * record has been saved, so the report can close the form and read its list again.</p>
 */
export interface EmbedProps {
  siteId: string;
  date: string;
  onDone: () => void;
}
