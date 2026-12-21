// What LDMS changes for the company, for the management view of the Dashboard: how much is now on record, how many
// deadlines the system watched and flagged, renewals done in time, and the exposure of cases the team closed.
import { query } from "../db";

export interface Impact {
  records: number; permits: number; agreements: number; library: number; caseFiles: number;
  reminders90: number; renewals12: number; renewalsOnTime12: number; casesClosed12: number; exposureClosed12: number;
}

export async function loadImpact(): Promise<Impact> {
  const [r] = await query<Impact>(
    `select
       (select count(*) from permits where not is_demo)::int as permits,
       (select count(*) from agreements where not is_demo and kind <> 'PSM')::int as agreements,
       (select count(*) from library where not is_demo)::int as library,
       (select count(*) from case_docs d join cases c on c.id = d.case_id where not c.is_demo)::int as "caseFiles",
       (select count(*) from reminders where status = 'sent' and sent_at >= now() - interval '90 days')::int as "reminders90",
       (select count(*) from permit_periods where closed_at >= now() - interval '365 days')::int as "renewals12",
       (select count(*) from permit_periods pp where pp.closed_at >= now() - interval '365 days'
          and (pp.expiry_date is null or (pp.closed_at at time zone 'Asia/Jakarta')::date <= pp.expiry_date))::int as "renewalsOnTime12",
       (select count(*) from cases where status = 'selesai' and not is_demo and closed_at >= current_date - 365)::int as "casesClosed12",
       (select coalesce(sum(exposure), 0) from cases where status = 'selesai' and not is_demo and closed_at >= current_date - 365)::float as "exposureClosed12"`,
  );
  return { ...r, records: r.permits + r.agreements + r.library + r.caseFiles };
}
