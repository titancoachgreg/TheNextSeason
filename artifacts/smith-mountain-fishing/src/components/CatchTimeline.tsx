import { useId, useState } from "react";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { getGetCatchTimelineQueryKey, useGetCatchTimeline, type GetCatchTimelineParams } from "@workspace/api-client-react";
import { useUserTimeZone } from "./UserTimeZone";

function bucketLabel(date: string, interval: string, full = false) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC", month: interval === "year" ? undefined : "short",
    day: interval === "day" || interval === "week" ? "numeric" : undefined,
    year: full || interval === "month" || interval === "year" ? "numeric" : undefined,
  }).format(new Date(`${date}T12:00:00Z`));
}

export function CatchTimeline({ groupId, anglerUserId, savedLocationId, speciesId, speciesName, timeOfDay, startTime, endTime, timeZone: selectedTimeZone }: { groupId: string; anglerUserId?: string; savedLocationId?: string; speciesId?: string; speciesName?: string; timeOfDay?: GetCatchTimelineParams["timeOfDay"]; startTime?: string; endTime?: string; timeZone?: string }) {
  const [period, setPeriod] = useState<NonNullable<GetCatchTimelineParams["period"]>>("all");
  const userTimeZone = useUserTimeZone();
  const timeZone = selectedTimeZone ?? userTimeZone;
  const id = useId();
  const timelineParams: GetCatchTimelineParams = { period, timeZone, ...(anglerUserId ? { anglerUserId } : {}), ...(savedLocationId ? { savedLocationId } : {}), ...(speciesId ? { speciesId } : {}), ...(timeOfDay ? { timeOfDay } : {}), ...(startTime && endTime ? { startTime, endTime } : {}) };
  const timeline = useGetCatchTimeline(timelineParams, { query: { queryKey: [...getGetCatchTimelineQueryKey(timelineParams), groupId], enabled: !!groupId } });
  const data = timeline.data;
  const total = data?.points.reduce((sum, point) => sum + point.count, 0) ?? 0;
  const interval = data?.interval ?? "day";
  const label = (date: string) => `${interval === "week" ? "Week of " : ""}${bucketLabel(date, interval, true)}`;
  return <section className="timeline-panel" aria-labelledby={`${id}-title`}>
    <div className="timeline-heading"><div><div className="kicker">DAYS ON THE WATER</div><h2 id={`${id}-title`}>Fish caught over time</h2><p>{timeZone.replaceAll("_", " ")} · {interval === "day" ? "Daily" : interval === "week" ? "Weekly" : interval === "month" ? "Monthly" : "Yearly"} totals</p></div>
      <label className="field" htmlFor={`${id}-period`}><span>Timeline period</span><select id={`${id}-period`} value={period} onChange={event => setPeriod(event.target.value as typeof period)} data-testid="select-timeline-period"><option value="30d">Last 30 days</option><option value="90d">Last 90 days</option><option value="365d">Last 365 days</option><option value="all">All time</option></select></label>
    </div>
    {timeline.isLoading ? <p className="timeline-status" role="status">Loading catch timeline…</p> : timeline.isError ?
      <p className="timeline-status" role="alert">Couldn’t load the timeline. <button type="button" className="account-link" onClick={() => void timeline.refetch()}>Try again</button></p> : data && <>
      <p className="timeline-total"><strong>{total}</strong> fish in this period{anglerUserId ? " for this angler" : " across your group"}{speciesName ? ` · ${speciesName}` : ""}{savedLocationId ? " at this saved spot" : ""}</p>
      <p className="timeline-caption">{bucketLabel(data.startDate, "day", true)} – {bucketLabel(data.endDate, "day", true)}</p>
      {total === 0 ? <p className="timeline-status">No fish logged in this period. Try a different period, angler, species, or saved spot.</p> :
        <div className="timeline-chart" aria-label={`${total} fish over time, grouped by ${interval} in ${timeZone}`}>
          <ResponsiveContainer width="100%" height={260}>
            <AreaChart data={data.points} accessibilityLayer margin={{ top: 12, right: 16, bottom: 8, left: -16 }}>
              <XAxis dataKey="date" tickFormatter={date => bucketLabel(date, interval)} minTickGap={30} tick={{ fontSize: 11, fill: "#617977" }} axisLine={false} tickLine={false} />
              <YAxis allowDecimals={false} domain={[0, (max: number) => Math.max(1, max)]} tick={{ fontSize: 11, fill: "#617977" }} axisLine={false} tickLine={false} />
              <Tooltip labelFormatter={date => label(String(date))} formatter={count => [Number(count), "Fish"]} contentStyle={{ borderRadius: 8, borderColor: "#d7dfd7", background: "#fffdf7" }} />
              <Area type="linear" dataKey="count" stroke="#176b70" strokeWidth={2} fill="#dcece2" dot={data.points.length <= 20 ? { r: 3 } : false} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>}
      <p className="timeline-caption">Empty {interval === "day" ? "days" : `${interval}s`} count as zero. {interval === "week" ? "Weeks start on Monday. " : ""}The first and last intervals may be partial. The period selector changes only the chart’s date span; the selected time-of-day, angler, species, and spot filters apply to both summary stats and this chart.</p>
      <details className="timeline-data"><summary>View timeline data</summary><div><table><caption>Fish counts in {timeZone}</caption><thead><tr><th scope="col">Period starting</th><th scope="col">Fish</th></tr></thead><tbody>{data.points.map(point => <tr key={point.date}><th scope="row">{label(point.date)}</th><td>{point.count}</td></tr>)}</tbody></table></div></details>
    </>}
  </section>;
}
