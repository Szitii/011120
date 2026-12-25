/** What every page is built of: the frame with its menu and warnings, panels, forms and switches. */
import type { VendorKey } from "../vendors.ts";
import { VERSION } from "../../version.ts";
import { Safe, html, word, time, money, name, waited } from "./html.ts";
import { vendorName } from "./companies.ts";

export interface Actor {
  id: string; kind: "HUMAN" | "AI"; displayName: string | null; handle: string | null;
  ownerId: string; ownerStatus: string; twinId: string | null; twinStatus: string | null;
}

/** companion_admin.limits (migration 0138): what one Owner may use a day, when background writing stops, and what was reached today (UTC). */
export interface Limits {
  owner: { dailyCalls: number; dailyCostMinor: number; currency: string };
  /** 0: background writing never stops for an Owner who stays away. */
  awayDays: number;
  today: {
    cap: { enabled: boolean; dailyCostMinor: number; currency: string; spentMinor: number;
      /** When a call was last refused for the cap, and when the cap was last set. */
      reachedAt: string | null; changedAt: string };
    /** The Owners a reply was refused for their daily limit, latest first (20 at most), and how many there are. */
    owners: { ownerId: string; displayName: string | null; at: string }[]; ownerCount: number;
    /** Companies that refused a call because the platform's account there is out of money. */
    providers: { provider: string; at: string }[];
    /** The names of the keys in use whose company says the balance is not enough. */
    keys: string[];
    /** Those whose company would not tell the balance, with what it answered; left out by an older database (migration 0149). */
    failing?: { name: string; why: string | null }[];
  };
}
/** companion_admin.backup_state (migration 0154): the last backup of the database, and since when they are noted. */
export interface BackupState { lastAt: string | null; since: string }
export interface Feature { key: string; enabled: boolean; updatedAt: string }

/** One model of the server's catalog, as far as the switches care. */
export interface CatalogEntry { readonly name: string; readonly provider: string; readonly model: string }

const STYLE = `
:root{color-scheme:light dark;--bg:#f5f5f7;--card:#fff;--fill:#f2f2f7;--fill2:#e8e8ed;--text:#1d1d1f;--sub:#6e6e73;--faint:#86868b;
--line:rgba(0,0,0,.08);--blue:#0071e3;--blue-soft:rgba(0,113,227,.1);--red:#e30000;--red-soft:rgba(255,59,48,.12);--green:#1a9e47;
--green-soft:rgba(52,199,89,.14);--orange:#c25e00;--orange-soft:rgba(255,149,0,.14);--ink:#1d1d1f;--shadow:0 1px 2px rgba(0,0,0,.04),0 4px 16px rgba(0,0,0,.04);
--side:rgba(246,246,248,.82)}
@media (prefers-color-scheme:dark){:root{--bg:#000;--card:#1c1c1e;--fill:#2c2c2e;--fill2:#3a3a3c;--text:#f5f5f7;--sub:#a1a1a6;--faint:#8e8e93;
--line:rgba(255,255,255,.1);--blue:#2997ff;--blue-soft:rgba(41,151,255,.16);--red:#ff6961;--red-soft:rgba(255,69,58,.18);--green:#30d158;
--green-soft:rgba(48,209,88,.16);--orange:#ffb340;--orange-soft:rgba(255,159,10,.16);--ink:#f5f5f7;--shadow:none;--side:rgba(28,28,30,.82)}}
*{box-sizing:border-box}
body{font:15px/1.55 -apple-system,BlinkMacSystemFont,"SF Pro Text","Helvetica Neue","PingFang SC","Microsoft YaHei",sans-serif;margin:0;color:var(--text);
background:var(--bg);-webkit-font-smoothing:antialiased;letter-spacing:-.01em}
a{color:var(--blue);text-decoration:none}a:hover{text-decoration:underline}
:focus-visible{outline:3px solid var(--blue);outline-offset:2px;border-radius:6px}
.shell{display:flex;min-height:100vh}
aside{width:232px;flex:none;position:sticky;top:0;height:100vh;overflow-y:auto;padding:20px 12px;background:var(--side);
-webkit-backdrop-filter:saturate(180%) blur(20px);backdrop-filter:saturate(180%) blur(20px);border-right:1px solid var(--line)}
aside .ver{margin:16px 10px 0;font-size:12px;color:var(--sub)}
aside .brand{display:block;font-size:17px;font-weight:600;color:var(--text);padding:4px 10px 14px;text-decoration:none}
nav p{margin:14px 10px 4px;font-size:12px;font-weight:600;color:var(--faint)}
nav a{display:flex;align-items:center;gap:10px;color:var(--text);font-size:14px;padding:6px 10px;border-radius:8px;margin:1px 0}
nav a:hover{background:var(--fill2);text-decoration:none}
nav a.on{background:var(--blue);color:#fff;font-weight:500}
nav a svg{width:22px;height:22px;flex:none;padding:4px;border-radius:6px;color:#fff;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}
nav a.on svg{background:rgba(255,255,255,.22)!important}
nav .badge{margin-left:auto;min-width:20px;padding:0 6px;border-radius:980px;background:#ff3b30;color:#fff;font-size:12px;font-weight:600;line-height:20px;text-align:center}
nav a.on .badge{background:#fff;color:var(--blue)}form.read{margin:0;flex-wrap:nowrap}form.read input{min-width:120px;flex:1}
main{flex:1;min-width:0;max-width:1240px;margin:0 auto;padding:26px 32px 64px}
@media (max-width:860px){.shell{display:block}
aside{position:sticky;z-index:5;width:auto;height:auto;padding:8px 12px;border-right:0;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:8px}
aside .brand{padding:4px 6px;font-size:15px;white-space:nowrap}nav{display:flex;gap:2px;overflow-x:auto;scrollbar-width:none}nav p{display:none}aside .ver{display:none}
nav a{white-space:nowrap;padding:6px 10px}nav a svg{display:none}main{padding:20px 16px 60px}}
.head{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:12px 16px;margin:0 0 16px}
h1{font-size:24px;line-height:1.2;font-weight:700;letter-spacing:-.02em;margin:0}
h2{font-size:15px;font-weight:600;letter-spacing:-.01em;margin:0 0 10px}main>h2{font-size:17px;margin:26px 0 10px}
h2 .links{font-weight:400;font-size:13px;margin-left:8px}
p{margin:10px 0}
.tools{display:flex;flex-wrap:wrap;align-items:center;gap:8px;color:var(--sub);font-size:13px}.tools form,.tools form.act{margin:0;gap:8px}.tools input[type=month]{padding:5px 10px}
.btn,button{display:inline-flex;align-items:center;justify-content:center;gap:4px;font:inherit;font-size:14px;font-weight:500;line-height:20px;padding:6px 16px;
border:0;border-radius:980px;background:var(--fill2);color:var(--text);cursor:pointer;text-decoration:none;white-space:nowrap;transition:filter .15s,background .15s}
.btn:hover,button:hover{filter:brightness(.95);text-decoration:none}.btn:active,button:active{filter:brightness(.88)}
form.act button,.primary{background:var(--blue);color:#fff}form.act button.danger,button.danger{background:var(--red);color:#fff}
.btn.on{background:var(--blue-soft);color:var(--blue)}.tools form.act button{background:var(--fill2);color:var(--text)}
section.panel{background:var(--card);border-radius:12px;padding:16px 18px;margin:14px 0;box-shadow:var(--shadow)}
.card{background:var(--card);border-radius:12px;padding:14px 16px;margin:12px 0;box-shadow:var(--shadow)}
.panel .card{background:var(--fill);box-shadow:none}
.scroll{overflow-x:auto;margin:0 -4px;padding:0 4px}table{border-collapse:collapse;width:100%}
th,td{border-bottom:1px solid var(--line);padding:6px 10px;text-align:left;vertical-align:top;font-size:14px}
th{color:var(--sub);font-weight:500;font-size:12px;white-space:nowrap;border-bottom-color:var(--line)}
tr:last-child td{border-bottom:0}tr:hover td{background:var(--fill)}
main>table,main>.scroll>table{background:var(--card);border-radius:12px;overflow:hidden;box-shadow:var(--shadow)}
td.num,th.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}td:first-child{white-space:nowrap}td .id{white-space:normal;word-break:break-all;min-width:12em;max-width:17em}
blockquote{margin:10px 0;padding:12px 16px;background:var(--fill);border-radius:12px;white-space:pre-wrap;word-break:break-word}
form.act{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:14px 0 4px}
input,select,textarea{font:inherit;font-size:14px;color:var(--text);padding:7px 12px;border:1px solid transparent;border-radius:10px;background:var(--fill);
transition:box-shadow .15s,border-color .15s}
input:focus,select:focus,textarea:focus{outline:0;border-color:var(--blue);box-shadow:0 0 0 4px var(--blue-soft);background:var(--card)}
input[type=checkbox]{width:18px;height:18px;accent-color:var(--blue);vertical-align:-3px;margin:0 4px 0 0}
form.act label{display:inline-flex;align-items:center;gap:6px;color:var(--sub);font-size:14px}
input[name=reason]{flex:1;min-width:220px}input[name=q]{flex:1;min-width:240px;padding:9px 14px}
form.sw{display:inline-flex;align-items:center;gap:12px;margin:0;vertical-align:middle}
button.switch,button.switch:hover{position:relative;width:51px;height:31px;padding:0;border:0;border-radius:16px;background:var(--fill2);flex:none;
transition:background .25s;filter:none}
button.switch::after{content:"";position:absolute;top:2px;left:2px;width:27px;height:27px;border-radius:50%;background:#fff;
box-shadow:0 3px 8px rgba(0,0,0,.15),0 1px 1px rgba(0,0,0,.16);transition:left .25s}
button.switch.on,button.switch.on:hover{background:#34c759}button.switch.on::after{left:22px}
textarea{line-height:1.6;width:100%;padding:12px 14px;resize:vertical}
pre.fixed{color:var(--sub)}
.own{background:var(--orange-soft);border-radius:14px;padding:14px 16px;margin:12px 0}.own.off{background:var(--red-soft)}
.own>b{margin-right:8px}
details.edit{margin-top:14px;padding-top:12px;border-top:1px solid var(--line)}details.fixed{margin:8px 0}details.fixed>summary{color:var(--sub);font-weight:400;font-size:13px}
dl.detail{margin:0;display:grid;grid-template-columns:max-content 1fr;gap:4px 12px}dl.detail dt{color:var(--sub);font-size:13px}dl.detail dd{margin:0}
details>summary{cursor:pointer;color:var(--blue);width:max-content;list-style:none;font-weight:500}details>summary::-webkit-details-marker{display:none}
details>summary::before{content:"";display:inline-block;width:6px;height:6px;margin:0 9px 2px 2px;border:solid currentColor;border-width:0 2px 2px 0;
transform:rotate(-45deg);transition:transform .2s}details[open]>summary::before{transform:rotate(45deg)}
.muted{color:var(--sub)}p.muted,div.muted{font-size:13px}
.tag{display:inline-block;padding:1px 9px;border-radius:980px;background:var(--fill2);color:var(--sub);font-size:12px;font-weight:500;line-height:20px}
.tag.bad{background:var(--red-soft);color:var(--red)}.tag.good{background:var(--green-soft);color:var(--green)}.tag{white-space:nowrap}.bad{color:var(--red)}
.ok{background:var(--green-soft);color:var(--green);padding:10px 16px;border-radius:12px;font-weight:500}
.toast{position:fixed;z-index:20;top:16px;left:50%;transform:translateX(-50%);margin:0;background:var(--card);color:var(--text);
box-shadow:0 8px 32px rgba(0,0,0,.18);border-radius:980px;padding:10px 20px;animation:toast 4.5s ease forwards;pointer-events:none}
.toast::before{content:"✓";display:inline-grid;place-items:center;width:20px;height:20px;margin-right:8px;border-radius:50%;background:#34c759;color:#fff;font-size:12px}
@keyframes toast{0%{opacity:0;top:4px}8%,80%{opacity:1;top:16px}100%{opacity:0;visibility:hidden}}
.alerts p{margin:0 0 10px;font-size:14px}.alerts .near{background:var(--orange-soft);color:var(--orange);padding:12px 16px;border-radius:12px}.alerts a{text-decoration:underline}
.err{background:var(--red-soft);color:var(--red);padding:12px 16px;border-radius:12px}pre{white-space:pre-wrap;word-break:break-word;margin:6px 0;font:inherit}
.thread{display:flex;flex-direction:column;gap:12px}
.msg{display:flex;flex-direction:column;align-items:flex-start;max-width:78%}.msg b{font-size:12px;font-weight:500;color:var(--sub);margin:0 12px 2px}
.msg pre{margin:0;padding:9px 14px;border-radius:18px;background:var(--fill2);line-height:1.45}
.msg .muted{font-size:11px;margin:2px 12px 0}.msg.me{align-self:flex-end;align-items:flex-end}.msg.me pre{background:var(--blue);color:#fff}
.msg.me pre .muted{color:rgba(255,255,255,.8)}
.kv2{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(360px,100%),1fr));gap:0 48px;align-items:start}table.kv{width:100%;table-layout:fixed}table.kv td:first-child{width:38%}table.kv td.num{width:22%}.kv2 table.kv:first-child tr:last-child td{border-bottom:1px solid var(--line)}table.kv td.num{padding-left:32px}table.kv td.muted{font-size:13px;padding-left:20px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:14px;margin:0 0 20px}.cards .card{margin:0}
.spend{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));gap:20px 40px;margin:0 0 20px}.spend .big{font-size:44px;letter-spacing:-.03em}
.spend .today{border-left:1px solid rgba(255,255,255,.15);padding-left:32px}.mid{font-size:26px;font-weight:600;margin:4px 0;font-variant-numeric:tabular-nums}
.spend .today.near .mid{color:#ffb340}.spend .today.over .mid{color:#ff6961}.mid .muted{font-size:15px;font-weight:400}.total summary{color:#64d2ff}.total details.edit{border-color:rgba(255,255,255,.15)}
.total input{background:rgba(255,255,255,.12);color:#fff}.total form.act label{color:rgba(255,255,255,.75)}
.card>.muted:first-child{font-size:13px;font-weight:500}
.big{font-size:30px;font-weight:600;line-height:1.2;letter-spacing:-.02em;margin:4px 0;font-variant-numeric:tabular-nums}.hero .big{font-size:44px;letter-spacing:-.03em}
.total{background:linear-gradient(160deg,#1d1d1f,#3a3a3c);color:#fff}.total .muted{color:rgba(255,255,255,.65)}
.warn{box-shadow:inset 0 0 0 2px var(--orange-soft),var(--shadow)}.warn .big{color:var(--orange)}
.card.bad{color:inherit;box-shadow:inset 0 0 0 2px var(--red-soft),var(--shadow)}.card.bad .mid,.warn .mid{color:var(--red)}.warn .mid{color:var(--orange)}
.alarm{box-shadow:inset 0 0 0 2px var(--red-soft),var(--shadow)}.alarm .big{color:var(--red)}
.bar{height:8px;background:var(--fill2);border-radius:4px;overflow:hidden;margin:10px 0}
.bar span{display:block;height:100%;background:var(--blue);border-radius:4px}.bar span.over{background:var(--red)}.bar span.near{background:#ff9500}
.seg{display:inline-flex;padding:2px;background:var(--fill2);border-radius:9px;gap:0}
.seg .btn{border-radius:7px;background:transparent;padding:4px 14px;font-size:13px}.seg .btn.on{background:var(--card);color:var(--text);
box-shadow:0 1px 3px rgba(0,0,0,.12)}.seg .btn:hover{filter:none;background:var(--fill)}.seg .btn.on:hover{background:var(--card)}
svg.chart{width:100%;height:auto;display:block;color:var(--ink)}svg.chart text{font-size:12px;fill:var(--faint)}svg.chart text.end{fill:var(--text);font-size:13px}
svg.chart .grid{stroke:var(--line);stroke-dasharray:4 3}svg.chart .frame{fill:none;stroke:var(--faint)}svg.chart rect.hit{fill:transparent}svg.chart rect.hit:hover{fill:var(--line)}
.legend{display:flex;flex-wrap:wrap;gap:16px;font-size:13px;color:var(--sub);margin:0 0 8px}
.legend i,.vhead i{display:inline-block;width:10px;height:10px;border-radius:50%;vertical-align:0;margin-right:6px}.legend i{border-radius:1px}
.links a{margin-right:16px}.vendors{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px;margin:6px 0 14px}.vendors .card{margin:0}.vendor .big{font-size:22px;margin:2px 0 4px}
.vhead,.mhead{display:flex;justify-content:space-between;gap:8px}table.lines{table-layout:fixed}table.lines td{padding:4px 0;border-bottom:1px solid var(--line)}
table.says td:first-child{white-space:normal}table.lines td:first-child{white-space:normal;word-break:break-word}table.lines td.num{width:88px}table.lines .muted{display:block;font-size:12px}
table.lines tr:hover td{background:none}
.sub{margin-top:14px;padding-top:12px;border-top:1px solid var(--line)}svg.spark{width:100%;height:36px;display:block;margin:4px 0}
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:4px 24px;margin:4px 0 8px}.facts div{font-size:13px;color:var(--sub)}
.facts div b{display:block;font-size:15px;font-weight:500;color:var(--text)}
.two{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(380px,100%),1fr));gap:16px;align-items:start;margin-top:20px}.two section.panel{margin:0 0 16px;min-width:0}
.item+.item{margin-top:14px;padding-top:14px;border-top:1px solid var(--line)}td details.edit{margin-top:6px;padding-top:0;border:0}td details.edit summary{font-size:13px}
form.reply{margin:14px 0 4px}form.reply textarea{min-height:64px}form.reply .row{display:flex;justify-content:flex-end;align-items:center;gap:14px;margin-top:8px}
form.reply label{color:var(--sub);font-size:14px}form.reply button{background:var(--blue);color:#fff}form.quick{margin:6px 0 0;justify-content:flex-end}form.act button.plain{background:transparent;color:var(--sub);padding:4px 0;font-weight:400;font-size:13px}
.report-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:8px}
.report-head form.quick{margin:0 0 0 auto}details.fb{padding:0}details.fb>summary{display:flex;gap:10px;align-items:center;width:auto;padding:12px 16px;color:var(--text);font-weight:400}
details.fb>summary .peek{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--sub)}details.fb>summary .muted{font-size:13px;white-space:nowrap}
details.fb>:not(summary){margin-left:16px;margin-right:16px}details.fb[open]{padding-bottom:14px}details.fb[open]>summary{border-bottom:1px solid var(--line);margin-bottom:12px}
.report-head b{font-size:17px}
.images{display:flex;flex-wrap:wrap;gap:10px;margin:6px 0}.images figure{margin:0;width:180px}.images img{width:180px;height:180px;object-fit:cover;border-radius:8px;display:block}
.empty{text-align:center;padding:48px 16px;color:var(--sub);background:var(--card);border-radius:18px;box-shadow:var(--shadow)}
@media (max-width:860px){h1{font-size:26px}.cards{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.cards.hero{grid-template-columns:1fr}
.card{padding:14px 16px}.big{font-size:24px}.hero .big{font-size:36px}section.panel{padding:18px 16px}.msg{max-width:90%}
.spend .big{font-size:36px}.spend .today{border-left:0;padding-left:0;border-top:1px solid rgba(255,255,255,.15);padding-top:16px}}
@media (prefers-reduced-motion:reduce){*{transition:none!important}.toast{animation-duration:6s}}`;

/** The sidebar: grouped like a phone's settings, each with a small line icon. */
const NAV: readonly (readonly [string, readonly (readonly [string, string, string, string])[]])[] = [
  ["处理", [["/reports", "举报", "#ff3b30", "M5 21V4h11l-2 4 2 4H5"], ["/feedback", "客服对话", "#34c759", "M4 5h16v11H9l-5 4z"],
    ["/announcements", "公告", "#ff2d55", "M4 10v4h3l6 4V6l-6 4zM16 9a4 4 0 0 1 0 6"], ["/owners", "用户与聊天", "#0a84ff", "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 4-6 8-6s8 2 8 6"],
    ["/access", "私聊申请", "#ff9f0a", "M6 11V8a6 6 0 0 1 12 0v3M5 11h14v10H5z"],
    ["/crisis", "危机提醒", "#ff3b30", "M12 21s-7-4.5-9-9a5 5 0 0 1 9-3 5 5 0 0 1 9 3c-2 4.5-9 9-9 9z"],
    ["/content", "内容安全", "#5856d6", "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4"],
    ["/pictures", "新图片", "#30b0c7", "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01"],
    ["/app-errors", "App 崩溃", "#8e8e93", "M7 2h10v20H7zM12 7v5M12 16h.01"],
    ["/data", "数据处理", "#bf5af2", "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"]]],
  ["数据", [["/stats", "运营数据", "#30b0c7", "M5 20V11M12 20V4M19 20v-6"], ["/retention", "留存", "#5856d6", "M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4"],
    ["/funnel", "漏斗", "#ff9f0a", "M4 5h16l-6 7v6l-4 2v-8z"],
    ["/costs", "花费", "#34c759", "M3 6h18v13H3zM3 10h18M7 15h4"],
    ["/system", "系统", "#8e8e93", "M4 4h16v7H4zM4 13h16v7H4zM8 7.5h.01M8 16.5h.01"]]],
  ["设置", [["/models", "模型与额度", "#5e5ce6", "M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4"],
    ["/prompts", "提示词", "#ff9500", "M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6"],
    ["/billing", "购买与会员", "#ff9f0a", "M5 8h14l-1 12H6zM9 8a3 3 0 0 1 6 0"],
    ["/kit", "模板与技能", "#af52de", "M4 5h7v7H4zM13 5h7v7h-7zM4 14h7v5H4zM13 14h7v5h-7z"],
    ["/covenant", "社区约定", "#34c759", "M6 3h12v18H6zM9 8h6M9 12h6M9 16h3"],
    ["/legal", "协议", "#0a84ff", "M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6zM9 12l2 2 4-4"],
    ["/badges", "徽章", "#ffcc00", "M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z"]]],
  ["记录", [["/log", "操作日志", "#636366", "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2"]]],
];

/** What waits: companion_admin.pending (migration 0156), the pictures nobody has looked at, and the closed accounts past their days. */
export interface Waiting {
  /** undefined: it could not be read. */
  counts: { reports: number; feedback: number; chatReports?: number; dmReports?: number;
    /** People with a serious crisis event nobody has dealt with, and since when the first one waits. */
    crisis?: number; crisisSince?: string | null;
    /** For a 主管: requests to read a chat; shared skills handed in, or reported while on the shelf. */
    access?: number | null; skills?: number | null } | undefined;
  /** undefined: it could not be read. */
  pictures: number | undefined; data: number;
}
/** Where the sidebar shows how many wait next to an entry, and a page the line about people in danger; the server fills them in (withPending). */
const PENDING = (path: string) => `<!--pending:${path}-->`, DANGER = "<!--danger-->";
const badge = (n: number) => n > 0 ? `<span class="badge" aria-label="${n} 条待处理">${Math.min(n, 99)}</span>` : "";
/**
 * A page with what waits: a number next to each entry of the menu (nothing when none), and at the top, for whoever is at
 * the console, that somebody spoke of killing themselves and nobody has dealt with it yet.
 */
export function withPending(page: string, now: Date, { counts, pictures, data }: Waiting): string {
  const numbers: Readonly<Record<string, number>> = { "/reports": counts?.reports ?? 0, "/feedback": counts?.feedback ?? 0, "/access": counts?.access ?? 0,
    "/crisis": counts?.crisis ?? 0, "/pictures": pictures ?? 0, "/data": data, "/kit": counts?.skills ?? 0 };
  const people = counts?.crisis ?? 0;
  const line = counts === undefined ? html`<p class="err">没能读到有多少人在等(危机提醒、客服对话、举报),菜单上的数字不能信。请刷新再试,或者直接打开<a href="/crisis">危机提醒</a>和<a href="/feedback">客服对话</a>看。</p>`
    : people > 0 ? html`<p class="err"><b>有 ${people} 位用户说了想死、自杀或自残这样的话,还没有人处理${
      counts.crisisSince ? `,最早的已经等了 ${waited(counts.crisisSince, now)}` : ""}。</b><a href="/crisis">现在去看</a></p>` : null;
  const unseen = counts !== undefined && pictures === undefined ? html`<p class="near">没能读到还有几张新图片没看,菜单上没有数字不等于都看过了。请打开<a href="/pictures">新图片</a>看。</p>` : null;
  return page.replace(/<!--pending:([^>]*)-->/g, (_, path: string) => badge(numbers[path] ?? 0))
    .replace(DANGER, () => line === null && unseen === null ? "" : html`<div class="alerts" role="alert">${line ?? ""}${unseen ?? ""}</div>`.text);
}

/** One is made every day; a computer that was off for one day is no news. */
const BACKUP_LATE_MS = 48 * 3_600_000;
/** Where a page says what was reached today; the server fills it in (withAlerts). */
const ALERTS = "<!--alerts-->";
/**
 * What an operator should hear of whatever page they open (only a 主管: a 客服 can do nothing about it):
 * the platform's daily cap, a company's account without money, Owners who used up their day, no backup for two days.
 * `limits` or `backup` undefined: it could not be read, and silence would look like a quiet day.
 */
export function withAlerts(page: string, zone: string, limits: Limits | undefined, vendors: readonly VendorKey[], backup: BackupState | undefined, now: Date): string {
  const late = backup !== undefined && now.getTime() - Date.parse(backup.lastAt ?? backup.since) > BACKUP_LATE_MS;
  const kept = backup === undefined ? html`<p class="err">没能读到最近一次备份是什么时候。刷新再试;一直这样就看后台的运行日志。</p>`
    : late ? html`<p class="err">${backup.lastAt === null ? "数据库还没有备份过" : `数据库最近一次备份是 ${time(zone, backup.lastAt)},已经过了两天以上`}。每天的备份在维护者的电脑上做:看它是不是关着,再看 ~/GE/011120-backups/daily.log 最后写了什么。现在就备份一次:在那台电脑上运行 bash ~/GE/011120-backup.sh。</p>` : "";
  const say = (some: readonly (Safe | "")[]) => {
    const lines = [...some, kept].filter((line): line is Safe => line !== "");
    return page.replace(ALERTS, () => lines.length === 0 ? "" : html`<div class="alerts" role="alert">${lines}</div>`.text);
  };
  if (limits === undefined) return say([html`<p class="err">没能读到今天的花费上限、余额和额度情况,所以这里可能少了提醒。刷新再试;一直这样就看后台的运行日志。</p>`]);
  const { cap, owners, ownerCount, providers, keys } = limits.today, share = cap.dailyCostMinor > 0 ? cap.spentMinor / cap.dailyCostMinor : 0;
  const stopped = cap.enabled && cap.reachedAt !== null && Date.parse(cap.reachedAt) >= Date.parse(cap.changedAt);
  const named = (name: string): string => { const v = vendors.find(vendor => vendor.keyEnv === name); return `${v === undefined ? name : vendorName(v.key)}${v?.backup ? "(备用 Key)" : ""}`; };
  const known = keys.map(name => vendors.find(v => v.keyEnv === name));
  return say([
    stopped ? html`<p class="err">今天的平台花费到了上限(${money(cap.spentMinor, cap.currency)} / ${money(cap.dailyCostMinor, cap.currency)}),平台模型现在不回复(最近一次拦下是 ${time(zone, cap.reachedAt)})。北京时间早上 8 点恢复;要现在恢复,到<a href="/costs">“花费”页</a>把上限调高。</p>`
      : cap.enabled && share >= 0.8 ? html`<p class="near">今天的平台花费已经是上限的 ${percent(cap.spentMinor, cap.dailyCostMinor)}(${money(cap.spentMinor, cap.currency)} / ${money(cap.dailyCostMinor, cap.currency)})。到 90% 家机就先不发语音、不写日记、不自动发帖,剩下的留给回复主人;到 100% 平台模型停到北京时间早上 8 点。上限在<a href="/costs">“花费”页</a>改。</p>`
      : "",
    ...keys.map(name => html`<p class="err">${named(name)} 的余额不够了,用它的调用会失败。去充值,或者在<a href="/models">“模型与额度”页</a>换一把 Key。</p>`),
    ...(limits.today.failing ?? []).map(({ name, why }) => html`<p class="err">${named(name)} 查不到余额:${why ?? "厂商没有说原因"}。写着 401 就是这把 Key 失效了,用它的调用都会失败,在<a href="/models">“模型与额度”页</a>换一把;连不上厂商的,每 10 分钟会再查一次。</p>`),
    ...providers.filter(p => !known.some(v => v?.key === p.provider)).map(p =>
      html`<p class="err">${vendorName(p.provider)} 今天拒绝过调用,因为我们的账户没钱了(最近一次 ${time(zone, p.at)})。充值后就恢复。</p>`),
    ownerCount === 0 ? "" : html`<p class="near">今天有 ${ownerCount} 位主人用完了每天的总额度:${owners.slice(0, 5).map((o, i) => html`${i === 0 ? "" : "、"}${ownerLink(o.ownerId, o.displayName)}`)}${
      ownerCount > 5 ? " 等" : ""}。他们用平台模型的家机要到北京时间早上 8 点才能再回复,除非现在把额度调高:在<a href="/models">“模型与额度”页</a>。</p>`,
  ]);
}

/** `tools` goes to the right of the title. */
export function page(title: string, at: string, body: Safe, done = false, tools: Safe | "" = ""): string {
  return html`<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · 管理后台</title><style>${new Safe(STYLE)}</style></head><body><div class="shell">
<aside><a class="brand" href="/reports">管理后台</a><nav>${NAV.map(([group, items]) => html`${group === "处理" ? "" : new Safe("<!--boss-->")}<p>${group}</p>${items.map(([path, label, color, icon]) =>
    html`${path === "/data" ? new Safe("<!--data-->") : ""}<a href="${path}" class="${at === path ? "on" : ""}"${at === path ? html` aria-current="page"` : ""}><svg viewBox="0 0 24 24" style="background:${color}" aria-hidden="true"><path d="${icon}"/></svg>${label}${
    new Safe(PENDING(path))}</a>${path === "/data" ? new Safe("<!--/data-->") : ""}`)}${group === "处理" ? "" : new Safe("<!--/boss-->")}`)}</nav><p class="ver">版本 ${VERSION}</p></aside>
<main>${done ? html`<p class="ok toast" role="status">操作已完成,已记入日志。</p>` : ""}${new Safe(DANGER)}${new Safe(ALERTS)}<div class="head"><h1>${title}</h1>${tools}</div>${body}</main></div></body></html>`.text;
}

/** A titled white block of the page. */
export const panel = (title: string | Safe, body: Safe) => html`<section class="panel"><h2>${title}</h2>${body}</section>`;
/** Under a form that punishes someone: the reason reaches them (migration 0095). */
export const TOLD = html`<p class="muted">移除、停用、封禁、下架时,原因会作为系统通知发到对方和我们的官方对话里(不说是谁举报的),对方可以在那里申诉。</p>`;
/** Under a form that gives something back (migration 0156). */
export const GIVEN_BACK = html`<p class="muted">对方会收到一条系统通知,说已经恢复;原因只记在日志里,不发给对方。</p>`;
/** A change form folded away under a link, so the page reads as the current state first. */
export const edit = (label: string, form: Safe) => html`<details class="edit"><summary>${label}</summary>${form}</details>`;
/** A switch that reaches everyone (#140): its state, whom it reaches, and a reason and a tick before it flips. */
export const guarded = (path: string, on: boolean, text: Safe | string, scope: string, back: string, fields: Safe) =>
  html`<span class="tag ${on ? "good" : "bad"}">${on ? "开" : "关"}</span> ${text}<div class="muted">作用范围:${scope}</div>
${edit(on ? "关掉…" : "打开…", act(path, on ? "关掉" : "打开", back, html`${fields}${hidden("enabled", on ? "off" : "on")}`, true))}`;
/** What goes to the right of a page's title. */
export const bar = (tools: Safe) => html`<div class="tools">${tools}</div>`;
/** A bar filled to `share` (0..1+): blue, amber from 80 %, red past 100 %. */
export const meter = (share: number) =>
  html`<div class="bar"><span class="${share > 1 ? "over" : share > 0.8 ? "near" : ""}" style="width:${Math.min(100, Math.round(share * 100))}%"></span></div>`;
export const percent = (part: number, whole: number) => whole > 0 ? `${Math.round(part / whole * 100)}%` : "—";

/** `typed`: what was in the form that is refused, to copy from. */
export function errorPage(title: string, message: string, back: string, typed: readonly string[] = []): string {
  return page(title, "", html`<p class="err">${message}</p><p><a href="${back}">返回</a></p>${typed.length === 0 ? ""
    : html`<p class="muted">你刚才写的在这里,可以先复制下来:</p>${typed.map(text => html`<textarea readonly rows="8">${text}</textarea>`)}`}`);
}

/** The page with `logSeen` in each of its forms: where the log ended before the page was read (admin/server.ts). */
export const withSeen = (page: string, seen: string): string =>
  page.replace(/<form [^>]*method="post"[^>]*>[^]*?(?=<\/form>)/g, form => `${form}${hidden("logSeen", seen).text}`);

export const hidden = (name: string, value: string | number) => html`<input type="hidden" name="${name}" value="${String(value)}">`;
/** A form that changes something: the operator must give a reason; a dangerous change also needs the box ticked. */
export function act(path: string, label: string, back: string, fields: Safe | "" = "", danger = false): Safe {
  return html`<form class="act" method="post" action="${path}"><input type="hidden" name="back" value="${back}">${fields}
<input name="reason" required maxlength="500" placeholder="原因(必填,会记入日志)">
${danger ? html`<label><input type="checkbox" name="confirm" value="yes" required> 确认</label>` : hidden("confirm", "yes")}<button class="${danger ? "danger" : ""}">${label}</button></form>`;
}
/**
 * A switch like a phone's: one click flips it. The reason in the log says which switch and which way;
 * `fields` carries what else the route needs, unchanged.
 */
export function toggle(path: string, on: boolean, what: string, back: string, fields: Safe | "" = "", text: Safe | string = ""): Safe {
  return html`<form class="sw" method="post" action="${path}"><input type="hidden" name="back" value="${back}">${fields}
<input type="hidden" name="enabled" value="${on ? "off" : "on"}"><input type="hidden" name="reason" value="点开关:${on ? "关掉" : "打开"}${what}">
<input type="hidden" name="confirm" value="yes"><button class="switch ${on ? "on" : ""}" role="switch" aria-checked="${on ? "true" : "false"}"
 aria-label="${what}" title="${on ? "点一下关掉" : "点一下打开"}"></button>${text}</form>`;
}
export const ownerLink = (id: string, label: string | null) => html`<a href="/owners/${id}">${name(label)}</a>`;
export const status = (table: Readonly<Record<string, string>>, value: string | null) =>
  html`<span class="tag ${value === "ACTIVE" ? "" : "bad"}">${word(table, value)}</span>`;

/** A form that needs no typed reason: what it does is the reason, and the log keeps the text. */
export const quick = (path: string, label: string, back: string, reason: string, fields: Safe | "" = "", primary = true) =>
  html`<form class="act quick" method="post" action="${path}">${hidden("back", back)}${hidden("reason", reason)}${hidden("confirm", "yes")}${fields}
<button class="${primary ? "" : "plain"}">${label}</button></form>`;

/** What an operator may do with what stays behind: nothing, look, or delete too. */
export type DataLevel = "NONE" | "VIEW" | "CLEAR";

/** companion_admin.whoami (migration 0096): who is at the console, and the limits a 客服 works within. */
export interface Me {
  login: string; supervisor: boolean; creditsToday: number;
  /** Migration 0144: whether this is the one in control of the data, what this operator may do with what stays behind of
   * deleted Companions and closed accounts, and how many of those accounts are past the days to be reminded of. */
  controller: boolean; data: DataLevel; dataDue: number | null;
  limits: { creditsPerAction: number; creditsPerDay: number; chatAccessHours: number; updatedAt: string };
}
