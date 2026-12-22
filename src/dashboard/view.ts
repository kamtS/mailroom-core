/* Studio dashboard. User data enters only through DOM text APIs in dashboardScript, never markup strings. */
export const styles = `
:root{color-scheme:dark;--desk:#141517;--panel:#303236;--panel-hi:#3d4045;--panel-lo:#26282b;--well:#161719;--well-hi:#1f2124;--ink:#e8e5de;--muted:#a0a3a8;--line:#1c1d20;--edge:#0a0b0c;--bevel:rgba(255,255,255,.10);--accent:#ffa53a;--accent-deep:#c06a08;--accent-ink:#ffb85e;--on-accent:#1d1204;--glow:rgba(255,165,58,.55);--rust:#ff5d4a;--rust-deep:#a82516;--rust-ink:#ff8577;--rustglow:rgba(255,93,74,.55);--rustbg:#3b201c;--green:#79e08c;--greenglow:rgba(121,224,140,.5);--greenbg:#1c2e20;--warning:#ffd23a;--warnbg:#373018;--lcd:#1a1f15;--lcd-ink:#c6ee7c;--shadow:rgba(0,0,0,.6);--screw:#9a9da3}
@media(prefers-color-scheme:light){:root:not([data-theme="dark"]){color-scheme:light;--desk:#8e9195;--panel:#c6c8cb;--panel-hi:#d6d8db;--panel-lo:#b5b7ba;--well:#a2a5a9;--well-hi:#acafb3;--ink:#111214;--muted:#3f4246;--line:#999ca0;--edge:#55585c;--bevel:rgba(255,255,255,.6);--accent:#f08c14;--accent-deep:#a85800;--accent-ink:#7a4100;--on-accent:#1d1204;--glow:rgba(240,140,20,.45);--rust:#e0392a;--rust-deep:#8f1a0e;--rust-ink:#8f1a0e;--rustglow:rgba(224,57,42,.45);--rustbg:#e2b7b1;--green:#2f9e48;--greenglow:rgba(47,158,72,.4);--greenbg:#b9d6bf;--warning:#e2b400;--warnbg:#dccf9c;--lcd:#9fae78;--lcd-ink:#18200d;--shadow:rgba(0,0,0,.3);--screw:#e4e6e9}}
:root[data-theme="light"]{color-scheme:light;--desk:#8e9195;--panel:#c6c8cb;--panel-hi:#d6d8db;--panel-lo:#b5b7ba;--well:#a2a5a9;--well-hi:#acafb3;--ink:#111214;--muted:#3f4246;--line:#999ca0;--edge:#55585c;--bevel:rgba(255,255,255,.6);--accent:#f08c14;--accent-deep:#a85800;--accent-ink:#7a4100;--on-accent:#1d1204;--glow:rgba(240,140,20,.45);--rust:#e0392a;--rust-deep:#8f1a0e;--rust-ink:#8f1a0e;--rustglow:rgba(224,57,42,.45);--rustbg:#e2b7b1;--green:#2f9e48;--greenglow:rgba(47,158,72,.4);--greenbg:#b9d6bf;--warning:#e2b400;--warnbg:#dccf9c;--lcd:#9fae78;--lcd-ink:#18200d;--shadow:rgba(0,0,0,.3);--screw:#e4e6e9}
*{box-sizing:border-box}
body{margin:0;background:var(--desk) repeating-linear-gradient(0deg,rgba(255,255,255,.012) 0 1px,transparent 1px 3px);color:var(--ink);font:13.5px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
button,input,select{font:inherit;color:inherit}
button{cursor:pointer;border:1px solid var(--edge);border-radius:4px;padding:7px 13px;background:linear-gradient(var(--panel-hi),var(--panel-lo));box-shadow:inset 0 1px 0 var(--bevel),0 1px 2px var(--shadow);font-weight:600;font-size:13px}
button:hover{filter:brightness(1.1)}
button:active{background:linear-gradient(var(--panel-lo),var(--panel));box-shadow:inset 0 2px 4px var(--shadow)}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
button:disabled{opacity:.45;cursor:not-allowed;filter:none}
.primary{background:linear-gradient(#ffc06a,#f08a14);color:var(--on-accent);border-color:#5e3500;box-shadow:inset 0 1px 0 rgba(255,255,255,.5),0 0 10px var(--glow)}
.primary:active{background:linear-gradient(#e47e0c,#ffb04a)}
.danger{color:var(--rust-ink)}
.link{border:0;background:none;box-shadow:none;padding:0;color:var(--accent-ink);text-decoration:underline;font-weight:600}
.link:active{background:none;box-shadow:none}
.muted{color:var(--muted)} .small{font-size:12.5px}
.wrap{max-width:1120px;margin:0 auto;padding:0 24px}
/* transport bar */
header.top{display:flex;justify-content:space-between;align-items:center;gap:12px;margin:14px 0 0;padding:8px 12px;border:1px solid var(--edge);border-radius:6px;background:linear-gradient(var(--panel-hi),var(--panel-lo));box-shadow:inset 0 1px 0 var(--bevel),0 4px 12px var(--shadow)}
.brand{font-weight:800;font-size:17px;letter-spacing:.2px;display:flex;align-items:center;gap:10px;text-shadow:0 1px 0 var(--edge)}
.mark{width:22px;height:16px;border-radius:3px;position:relative;background:radial-gradient(circle at 50% 30%,#ffe0a8,var(--accent) 60%,var(--accent-deep));box-shadow:0 0 10px var(--glow),inset 0 0 0 1px rgba(0,0,0,.4)}
.mark:after{content:"";position:absolute;left:4px;right:4px;top:6px;height:2px;background:var(--on-accent);opacity:.7}
.top nav{display:flex;gap:6px;font-size:13px;flex-wrap:wrap}
.top nav .link{text-decoration:none;color:var(--ink);border:1px solid var(--edge);border-radius:4px;padding:4px 10px;background:linear-gradient(var(--panel),var(--panel-lo));box-shadow:inset 0 1px 0 var(--bevel)}
.lede{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:12px;padding:18px 0 14px}
h1{font-size:15px;line-height:1.2;margin:0 0 8px;letter-spacing:1.4px;text-transform:uppercase;color:var(--muted);text-shadow:0 1px 0 var(--bevel)}
.notices{display:flex;flex-wrap:wrap;gap:4px 18px;min-height:34px;align-items:center;padding:7px 14px;border:1px solid var(--edge);border-radius:4px;background:var(--lcd);box-shadow:inset 0 2px 6px rgba(0,0,0,.55),0 1px 0 var(--bevel);font:600 12.5px/1.3 ui-monospace,Menlo,"Courier New",monospace;color:var(--lcd-ink);letter-spacing:.3px}
.notice{display:inline-flex;align-items:center;gap:7px}
.notice:before{content:"";width:7px;height:7px;border-radius:50%;background:currentColor;box-shadow:0 0 6px currentColor}
.notice.send{color:var(--rust)}
.notice.warn{color:var(--warning)}
.notice.ok{color:var(--green)}
:root[data-theme="light"] .notice{color:var(--lcd-ink)}:root[data-theme="light"] .notice.send:before{background:var(--rust)}:root[data-theme="light"] .notice.warn:before{background:#6b5200;box-shadow:none}:root[data-theme="light"] .notice.ok:before{background:var(--green)}
.right-tools{display:grid;gap:10px;justify-items:end}
.seg{display:inline-flex;gap:3px;padding:3px;border:1px solid var(--edge);border-radius:5px;background:var(--well);box-shadow:inset 0 1px 3px var(--shadow)}
.seg button{border-radius:3px;padding:5px 14px;font-size:12px;letter-spacing:.6px;text-transform:uppercase}
.seg button[aria-pressed="true"]{background:linear-gradient(#ffc06a,#f08a14);color:var(--on-accent);border-color:#5e3500;box-shadow:inset 0 1px 0 rgba(255,255,255,.5),0 0 8px var(--glow)}
.legend{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:12px;color:var(--muted);align-items:center;justify-content:flex-end}
.legend .k{display:inline-flex;align-items:center;gap:6px}
.swatch{display:inline-block;width:28px;height:6px;border-radius:3px;background:linear-gradient(#ffd08f,var(--accent) 45%,var(--accent-deep));box-shadow:0 2px 2px var(--shadow)}
.swatch.s{background:linear-gradient(#ffb3a8,var(--rust) 45%,var(--rust-deep))}
.swatch.f{background:repeating-linear-gradient(90deg,var(--warning) 0 6px,#111 6px 12px)}
/* LED keys */
.letters{display:flex;gap:4px}
.L{width:24px;height:24px;display:grid;place-items:center;border-radius:3px;font:700 11px/1 ui-monospace,Menlo,monospace;border:1px solid var(--edge);color:var(--muted);background:linear-gradient(var(--well),var(--well-hi));box-shadow:inset 0 1px 3px var(--shadow),0 1px 0 var(--bevel)}
.L.on{background:radial-gradient(circle at 50% 30%,#ffe3b0,var(--accent) 58%,var(--accent-deep));color:var(--on-accent);border-color:#4e2c00;box-shadow:0 0 8px var(--glow),inset 0 1px 0 rgba(255,255,255,.55)}
.L.on.s{background:radial-gradient(circle at 50% 30%,#ffc8bf,var(--rust) 58%,var(--rust-deep));color:#fff;border-color:#3e0d07;box-shadow:0 0 9px var(--rustglow),inset 0 1px 0 rgba(255,255,255,.45)}
.L.na{opacity:.4;background:repeating-linear-gradient(45deg,var(--well) 0 3px,var(--well-hi) 3px 6px)}
.mini .L{width:18px;height:18px;font-size:10px;border-radius:2px}
.mini{gap:3px}
.status{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600}
.status.wait{color:var(--warning)}
.status.ok{color:var(--green)}
:root[data-theme="light"] .status.wait{color:#6b5200}
.dot{width:8px;height:8px;border-radius:50%;background:currentColor;box-shadow:0 0 6px currentColor}
.status.wait .dot{animation:pulse 1.4s infinite}
@keyframes pulse{50%{opacity:.25;box-shadow:none}}
/* rack chassis (grid + board) */
.rack-wrap,.board{border:1px solid var(--edge);border-radius:6px;box-shadow:inset 0 1px 0 var(--bevel),inset 0 -1px 0 rgba(0,0,0,.3),0 8px 22px var(--shadow);background:radial-gradient(circle at 11px 11px,var(--screw) 0 3px,rgba(0,0,0,.55) 3.6px,transparent 4.6px),radial-gradient(circle at calc(100% - 11px) 11px,var(--screw) 0 3px,rgba(0,0,0,.55) 3.6px,transparent 4.6px),radial-gradient(circle at 11px calc(100% - 11px),var(--screw) 0 3px,rgba(0,0,0,.55) 3.6px,transparent 4.6px),radial-gradient(circle at calc(100% - 11px) calc(100% - 11px),var(--screw) 0 3px,rgba(0,0,0,.55) 3.6px,transparent 4.6px),repeating-linear-gradient(90deg,rgba(255,255,255,.015) 0 1px,transparent 1px 4px),linear-gradient(var(--panel),var(--panel-lo))}
.rack-wrap{padding:18px 22px}
.rack-scroll{overflow-x:auto}
table.rack{border-collapse:separate;border-spacing:6px;min-width:100%}
.rack th{font-weight:400;text-align:left;vertical-align:bottom}
.colhead,.rowhead{display:block;width:100%;text-align:left;border:1px solid var(--edge);background:linear-gradient(var(--panel-hi),var(--panel));box-shadow:inset 0 1px 0 var(--bevel),0 2px 4px var(--shadow);font-weight:400}
.colhead{border-radius:4px 4px 2px 2px;padding:7px 10px;min-width:170px;border-top:3px solid var(--accent-deep)}
.colhead .addr{font-weight:700;display:block;font-size:13px;overflow-wrap:anywhere}
.sub{font-size:11.5px;color:var(--muted)}
.sub.warn{color:var(--warning);font-weight:700}
:root[data-theme="light"] .sub.warn{color:#6b5200}
.rowhead{border-radius:4px;padding:9px 12px;min-width:160px;border-left:3px solid var(--accent-deep)}
.rowhead b{display:block;font-size:14px}
.corner{font-size:11px;color:var(--muted);padding:0 4px 6px;letter-spacing:.8px;text-transform:uppercase}
.slot{position:relative;display:flex;flex-direction:column;justify-content:space-between;gap:8px;width:100%;min-width:170px;min-height:74px;text-align:left;border:1px solid var(--edge);border-radius:3px;background:linear-gradient(var(--well),var(--well-hi));padding:14px 10px 8px;box-shadow:inset 0 2px 6px var(--shadow),0 1px 0 var(--bevel);font-weight:400}
.slot:before{content:"";position:absolute;left:8px;right:8px;top:5px;height:3px;border-radius:2px;background:rgba(0,0,0,.45);box-shadow:inset 0 1px 1px rgba(0,0,0,.4)}
.slot:hover{border-color:var(--accent-deep)}
.slot:active{box-shadow:inset 0 3px 8px var(--shadow)}
.slot.has{background:linear-gradient(var(--panel-hi),var(--panel));box-shadow:inset 0 1px 0 var(--bevel),0 2px 4px var(--shadow)}
.slot.has:before{background:var(--accent);box-shadow:0 0 7px var(--glow)}
.slot.sending:before{background:var(--rust);box-shadow:0 0 7px var(--rustglow)}
.slot .state{font-size:12px;color:var(--muted)}
.slot.empty .state{font-style:italic}
.ghost{display:grid;place-items:center;width:100%;min-height:60px;min-width:150px;border:1px dashed var(--muted);border-radius:4px;background:rgba(0,0,0,.12);box-shadow:inset 0 1px 4px var(--shadow);color:var(--muted);font-weight:600}
.ghost:hover{color:var(--accent-ink);border-color:var(--accent)}
.setup{margin:0 0 14px;padding:10px 14px;border:1px solid var(--edge);border-left:4px solid var(--accent);background:linear-gradient(var(--panel-hi),var(--panel));box-shadow:inset 0 1px 0 var(--bevel);border-radius:4px;display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;justify-content:space-between}
.setup ol{margin:0;padding-left:18px;display:flex;flex-wrap:wrap;gap:4px 22px;font-size:13.5px}
.setup li.done{color:var(--muted);text-decoration:line-through}
.setup li.next{font-weight:800;color:var(--accent-ink)}
/* wiring view */
.board{position:relative;padding:22px 26px;display:grid;grid-template-columns:minmax(0,1fr) minmax(150px,1.15fr) minmax(0,1fr);gap:0;min-height:260px;user-select:none}
.board.dim .cable:not(.hot),.board.dim .jack:not(.hot){opacity:.14}
.board.dim .card:not(.hot){opacity:.5}
#cables{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible;z-index:1}
.cable{fill:none;stroke:var(--accent);stroke-width:6;stroke-linecap:round;transition:opacity .15s}
.cable.s{stroke:var(--rust);stroke-width:7}
.cable.f{stroke:var(--warning)}
.cable.stripe{stroke:#111;stroke-dasharray:6 7;stroke-width:6;stroke-linecap:butt}
.cable.shine{stroke:rgba(255,255,255,.42);stroke-width:1.6}
.cable.shadow{stroke:rgba(0,0,0,.45);stroke-width:8}
.cable.pending{stroke:var(--muted);stroke-dasharray:3 8;stroke-width:5}
.col{display:grid;align-content:start;gap:14px;position:relative;z-index:2}
.col h2{font:700 10.5px/1 system-ui,sans-serif;letter-spacing:1.6px;text-transform:uppercase;color:var(--muted);margin:0 0 2px;text-shadow:0 1px 0 var(--bevel)}
.col.right h2{text-align:right}
.card{position:relative;display:block;width:100%;text-align:left;border:1px solid var(--edge);border-radius:5px;background:linear-gradient(var(--panel-hi),var(--panel-lo));box-shadow:inset 0 1px 0 var(--bevel),0 3px 8px var(--shadow);padding:9px 14px;font-weight:400;min-height:60px;transition:opacity .15s}
.col.left .card{padding-right:30px;border-left:3px solid var(--accent-deep)}
.col.right .card{padding-left:30px;border-right:3px solid var(--accent-deep)}
.card b{display:block;font-size:14px;overflow-wrap:anywhere}
.card.armed{border-color:var(--accent);box-shadow:0 0 0 2px var(--accent),0 0 18px var(--glow)}
.sock{position:absolute;top:50%;width:26px;height:26px;margin-top:-13px;border-radius:50%;border:1px solid var(--edge);padding:0;z-index:3;cursor:crosshair;touch-action:none;background:radial-gradient(circle,#030303 0 4.5px,#2b2c2e 5px 6.5px,#d5d8dc 7px 8.5px,#8b8f95 9px 10.5px,#4a4d52 11px);box-shadow:0 2px 4px var(--shadow)}
.sock:active{background:radial-gradient(circle,#030303 0 4.5px,#2b2c2e 5px 6.5px,#d5d8dc 7px 8.5px,#8b8f95 9px 10.5px,#4a4d52 11px)}
.sock.plugged{box-shadow:0 0 0 2px var(--accent),0 0 12px var(--glow)}
.sock.plugged.s{box-shadow:0 0 0 2px var(--rust),0 0 12px var(--rustglow)}
.col.left .sock{right:-13px}
.col.right .sock{left:-13px}
.board.arming .col.right .sock{animation:ring 1.1s infinite}
@keyframes ring{50%{box-shadow:0 0 0 6px var(--glow)}}
.sock:hover{transform:scale(1.12);filter:none}
.jack{position:absolute;z-index:3;display:flex;align-items:center;gap:6px;border:1px solid var(--edge);border-radius:4px;background:linear-gradient(var(--panel-hi),var(--panel-lo));padding:4px 6px;font-weight:400;box-shadow:inset 0 1px 0 var(--bevel),0 3px 8px var(--shadow);transition:opacity .15s}
.jack.s{border-color:var(--rust-deep)}
.hint{position:absolute;left:50%;top:14px;transform:translateX(-50%);z-index:3;font-size:12px;color:var(--muted);text-align:center;max-width:46%;pointer-events:none}
.board.arming .hint{color:var(--accent-ink);font-weight:700}
.col .ghost{min-height:48px;min-width:0}
footer{padding:22px 0 30px;font-size:12px;color:var(--muted)}
:root[data-theme="light"] footer,:root[data-theme="light"] .corner{color:#1d1f22}
/* popover */
.pop{position:fixed;z-index:40;width:360px;max-width:calc(100vw - 24px);background:linear-gradient(var(--panel),var(--panel-lo));border:1px solid var(--edge);border-radius:6px;box-shadow:inset 0 1px 0 var(--bevel),0 16px 40px var(--shadow);overflow:hidden}
.pop[hidden]{display:none}
.pop-h{padding:10px 12px 8px;border-bottom:1px solid var(--edge);display:flex;justify-content:space-between;gap:8px;align-items:flex-start;background:linear-gradient(var(--panel-hi),var(--panel))}
.pop-h .who{font-weight:800}
.pop-b{padding:10px 12px;display:grid;gap:5px}
.pop-f{padding:10px 12px;border-top:1px solid var(--edge);display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;background:var(--panel-lo)}
.tog{display:grid;grid-template-columns:auto 1fr;gap:2px 10px;align-items:start;padding:7px 8px;border-radius:4px;border:1px solid transparent}
.tog:hover{background:rgba(0,0,0,.12);border-color:var(--edge)}
.tog input,.client input{appearance:none;-webkit-appearance:none;width:20px;height:20px;margin:1px 0 0;border:1px solid var(--edge);border-radius:3px;background:linear-gradient(var(--well),var(--well-hi));box-shadow:inset 0 1px 3px var(--shadow),0 1px 0 var(--bevel);cursor:pointer}
.client input{border-radius:50%}
.tog input:checked,.client input:checked{background:radial-gradient(circle at 50% 30%,#ffe3b0,var(--accent) 58%,var(--accent-deep));box-shadow:0 0 9px var(--glow),inset 0 1px 0 rgba(255,255,255,.55)}
.tog.s input:checked{background:radial-gradient(circle at 50% 30%,#ffc8bf,var(--rust) 58%,var(--rust-deep));box-shadow:0 0 9px var(--rustglow)}
.tog input:disabled,.client input:disabled{opacity:.35;cursor:not-allowed}
.tog .n{font-weight:700}
.tog .d{grid-column:2;font-size:12px;color:var(--muted)}
.tog .b{grid-column:2;font-size:12px;color:var(--warning)}
:root[data-theme="light"] .tog .b{color:#6b5200}
.tog.na .n{color:var(--muted)}
.tog.s.on{background:var(--rustbg);border-color:var(--rust-deep)}
.tog.s .n{color:var(--rust-ink)}
.sendwarn{border:1px solid var(--rust-deep);border-left:4px solid var(--rust);background:var(--rustbg);padding:10px 12px;border-radius:4px;font-size:13.5px}
.warnbox{border:1px solid var(--edge);border-left:4px solid var(--warning);background:var(--warnbg);padding:8px 10px;border-radius:4px;font-size:12.5px}
.okbox{border-left:4px solid var(--green);background:var(--greenbg);padding:10px 12px;border-radius:4px;font-size:13.5px}
.close{border:0;background:none;box-shadow:none;font-size:20px;line-height:1;padding:2px 6px;color:var(--muted)}
.close:active{background:none;box-shadow:none}
/* drawers */
dialog{border:1px solid var(--edge);background:linear-gradient(var(--panel),var(--panel-lo));color:var(--ink);padding:0;box-shadow:0 0 40px var(--shadow)}
dialog::backdrop{background:rgba(5,6,8,.55)}
dialog.drawer{margin:0 0 0 auto;top:0;bottom:0;height:auto;max-height:none;overflow:auto;width:min(500px,100vw);max-width:100vw;border-width:0 0 0 1px}
dialog.modal{border-radius:6px;width:min(480px,calc(100vw - 32px))}
.d-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;padding:14px 18px;border-bottom:1px solid var(--edge);position:sticky;top:0;background:linear-gradient(var(--panel-hi),var(--panel));box-shadow:inset 0 1px 0 var(--bevel);z-index:1}
.d-head .kicker{font-size:10.5px;letter-spacing:1.4px;text-transform:uppercase;color:var(--accent-ink);font-weight:700}
.d-head h2{margin:0;font-size:18px}
.d-body{padding:16px 18px;display:grid;gap:14px}
.d-foot{display:flex;justify-content:flex-end;gap:8px;padding:12px 18px;border-top:1px solid var(--edge);position:sticky;bottom:0;background:var(--panel-lo);flex-wrap:wrap}
.box{border:1px solid var(--edge);border-radius:5px;padding:12px 14px;background:rgba(0,0,0,.14);box-shadow:inset 0 1px 4px var(--shadow),0 1px 0 var(--bevel)}
.box h3{margin:0 0 6px;font-size:11px;letter-spacing:1.3px;text-transform:uppercase;color:var(--muted)}
.line{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:7px 0;border-top:1px solid rgba(0,0,0,.35)}
.line:first-of-type{border-top:0}
.field{display:grid;gap:6px}
.field label{font-weight:700;font-size:13px}
.field input{border:1px solid var(--edge);border-radius:4px;padding:8px 10px;background:linear-gradient(var(--well),var(--well-hi));box-shadow:inset 0 1px 3px var(--shadow)}
.code{font-family:ui-monospace,Menlo,"Courier New",monospace;background:var(--lcd);color:var(--lcd-ink);border:1px solid var(--edge);border-radius:4px;padding:10px;white-space:pre-wrap;word-break:break-all;font-size:12px;margin:0;box-shadow:inset 0 2px 6px rgba(0,0,0,.5)}
.steps-bar{display:flex;gap:6px;font-size:11px;letter-spacing:.6px;text-transform:uppercase;color:var(--muted)}
.steps-bar span{flex:1;padding-top:7px;position:relative}
.steps-bar span:before{content:"";position:absolute;left:0;right:0;top:0;height:4px;border-radius:2px;background:var(--well);box-shadow:inset 0 1px 2px var(--shadow)}
.steps-bar span.on{color:var(--ink);font-weight:700}
.steps-bar span.on:before{background:var(--accent);box-shadow:0 0 7px var(--glow)}
.clients{display:grid;gap:6px}
.client{display:grid;grid-template-columns:auto 1fr;gap:2px 12px;align-items:start;padding:9px 12px;border:1px solid var(--edge);border-radius:4px;background:linear-gradient(var(--panel-hi),var(--panel));box-shadow:inset 0 1px 0 var(--bevel);cursor:pointer}
.client .n{font-weight:700}
.client .d{grid-column:2;font-size:12px;color:var(--muted)}
.client.off{cursor:not-allowed;opacity:.6;background:rgba(0,0,0,.12)}
.client:has(input:checked){border-color:var(--accent);box-shadow:0 0 0 1px var(--accent),0 0 12px var(--glow)}
.steps{list-style:none;margin:0;padding:0;display:grid;gap:14px}
.steps li{display:grid;grid-template-columns:26px 1fr;gap:10px;align-items:start}
.gn{width:26px;height:26px;border-radius:50%;display:grid;place-items:center;font:700 12px/1 ui-monospace,Menlo,monospace;background:radial-gradient(circle at 50% 30%,#ffe3b0,var(--accent) 58%,var(--accent-deep));color:var(--on-accent);box-shadow:0 0 8px var(--glow),inset 0 0 0 1px rgba(0,0,0,.35)}
.gb{display:grid;gap:6px;min-width:0}
.gt{font-weight:700}
.cp{position:relative}
.cp .code{padding-right:86px;max-height:76px;overflow:auto}
.cp .copy{position:absolute;top:6px;right:6px;padding:3px 10px;font-size:11.5px}
.keyv{font-size:13.5px;letter-spacing:.5px;color:var(--accent-ink)}
:root:not([data-theme="light"]) .keyv{color:#ffc37a}
.live{display:flex;gap:12px;align-items:flex-start;padding:12px 14px;border:1px solid var(--edge);border-radius:5px;background:rgba(0,0,0,.14);box-shadow:inset 0 1px 4px var(--shadow)}
.live.ok{border-color:var(--green);background:var(--greenbg)}
.tick{width:26px;height:26px;border-radius:50%;display:grid;place-items:center;background:radial-gradient(circle at 50% 30%,#d8ffe0,var(--green) 60%,#1d6b2e);color:#06210d;font-weight:800;flex:none;box-shadow:0 0 10px var(--greenglow)}
.live .spinner{flex:none;margin-top:2px}
.spinner{width:18px;height:18px;border:3px solid var(--well);border-top-color:var(--accent);border-radius:50%;animation:spin 1s linear infinite;display:inline-block;vertical-align:middle;margin-right:8px}
@keyframes spin{to{transform:rotate(360deg)}}
.hist{list-style:none;margin:0;padding:0}
.hist li{padding:9px 0;border-top:1px solid rgba(0,0,0,.35);font-size:13.5px;display:flex;justify-content:space-between;gap:12px}
.toast{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);background:var(--lcd);color:var(--lcd-ink);border:1px solid var(--edge);font-family:ui-monospace,Menlo,monospace;padding:10px 16px;border-radius:4px;font-weight:600;font-size:13px;box-shadow:inset 0 2px 6px rgba(0,0,0,.5),0 6px 20px rgba(0,0,0,.4);max-width:calc(100vw - 32px);z-index:60}
.toast[hidden]{display:none}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
@media(max-width:700px){
 .wrap{padding:0 16px}
 header.top{margin-top:10px}
 .right-tools{justify-items:start}
 .legend{justify-content:flex-start}
 .rack-wrap{padding:12px 8px;margin:0 -8px}
 table.rack{border-spacing:5px}
 .rowhead{min-width:112px;padding:8px}
 .colhead,.slot{min-width:150px}
 .board{grid-template-columns:minmax(0,1fr) 92px minmax(0,1fr);padding:16px 10px;margin:0 -8px}
 .card{padding:8px 10px;font-size:12.5px}
 .col.left .card{padding-right:18px}.col.right .card{padding-left:18px}
 .card b{font-size:13px}
 .jack{padding:3px 4px}
 .jack .mini .L{width:14px;height:14px;font-size:9px}
 .hint{display:none}
 .board.arming .hint{display:block;top:auto;bottom:6px;max-width:90%;font-size:12px}
 .pop{left:8px!important;right:8px;bottom:8px;top:auto!important;width:auto}
}

/* ---- polish pass: fixed geometry ---- */
[tabindex="-1"]:focus{outline:none}
.client{min-height:58px;align-content:center}
.client .d,.client .n{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
:root{--u:8px;--card-h:64px;--slot-h:80px;--head-h:60px;--row-w:200px}
.lede{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:12px 24px;padding:20px 0 16px}
.lede h1{margin:0;line-height:32px}
.lede .seg{justify-self:end}
.seg button{width:92px;padding:0;height:26px;line-height:24px;text-align:center}
.notices{grid-column:1/-1;margin:0;height:36px;min-height:36px;padding:0 14px;flex-wrap:nowrap;overflow:hidden;white-space:nowrap}
.legend{grid-column:1/-1;justify-content:flex-start;height:20px;flex-wrap:nowrap;white-space:nowrap;margin-top:-2px}
.legend .sep{width:1px;height:18px;background:var(--edge);box-shadow:1px 0 0 var(--bevel)}
.legend .L{width:20px;height:20px;font-size:10px}
/* shared chassis padding */
.rack-wrap,.board{padding:24px}
/* wiring modules: one fixed height */
.col{gap:12px}
.col h2{height:16px;line-height:16px;margin:0}
.card,.col .ghost{height:var(--card-h);min-height:var(--card-h)}
.card{display:flex;flex-direction:column;justify-content:center;gap:2px;padding-top:0;padding-bottom:0}
.card b,.card .sub,.card .status{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;line-height:18px}
.card .status{display:flex}
.hint{top:24px;height:16px;line-height:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.jack{height:28px;padding:0 5px}
/* grid: fixed table, equal cells */
table.rack{table-layout:fixed;border-spacing:8px;margin:0}.rack-scroll{margin:-8px}
.rack th,.rack td{padding:0;vertical-align:top}
.rack thead th:first-child,.rack tbody th{width:var(--row-w)}
.rack thead th.corner{height:var(--head-h);vertical-align:bottom;padding:0 4px 8px;line-height:16px}
.colhead,.rack thead .ghost{height:var(--head-h);min-height:0;min-width:0;display:flex;flex-direction:column;justify-content:center;padding:0 12px}
.colhead{border-top-width:3px}
.colhead{position:relative}.colhead.f{border-top-color:#111}.colhead.f:before{content:"";position:absolute;left:-1px;right:-1px;top:-3px;height:3px;border-radius:4px 4px 0 0;background:repeating-linear-gradient(90deg,var(--warning) 0 8px,#111 8px 16px)}
.colhead .addr,.colhead .sub,.rowhead b,.rowhead .sub,.rowhead .status,.slot .state{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;line-height:18px}
.rowhead,.slot,.rack tbody .ghost{height:var(--slot-h);min-height:0;min-width:0}
.rowhead{display:flex;flex-direction:column;justify-content:center;gap:2px;padding:0 12px}
.rowhead .status{display:flex}.rack-scroll.over tbody th[scope=row],.rack-scroll.over thead th.corner{position:sticky;left:0;z-index:2;background:var(--panel);box-shadow:8px 0 0 var(--panel),14px 0 10px -6px var(--shadow)}.rack-scroll{scrollbar-color:var(--edge) transparent}
.slot{padding:16px 12px 10px;justify-content:space-between}
.ghost{min-width:0}
@media(max-width:700px){
 .lede{grid-template-columns:minmax(0,1fr) auto}
 .notices,.legend{grid-column:1/-1}
 .notices{height:auto;min-height:36px;padding:6px 12px;flex-wrap:wrap;white-space:normal}
 .legend{justify-content:flex-start;height:auto;flex-wrap:wrap;gap:8px 12px}
 .legend .sep{display:none}
 :root{--card-h:56px;--slot-h:80px;--head-h:56px;--row-w:156px}
 .lede h1{font-size:11px;letter-spacing:1px;white-space:nowrap}
 .seg button{width:70px}
 header.top{padding:8px 10px}
 .brand{font-size:15px;gap:8px}
 .top nav{gap:4px;flex-wrap:nowrap}
 .top nav .link{padding:3px 7px;font-size:12px}
 .rack-wrap,.board{padding:16px 10px}
 .hint{top:auto}
}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}

/* ---- shipped dashboard additions ---- */
[hidden]{display:none!important}
a{color:var(--accent-ink)}
.visually-hidden{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.message{margin:12px 0 0;padding:9px 14px;border:1px solid var(--edge);border-left:4px solid var(--green);border-radius:4px;background:var(--panel-lo);font-size:13px}
.message.error{border-left-color:var(--rust);color:var(--rust-ink)}
.message[hidden]{display:none}
.error{margin:0;color:var(--rust-ink);font-size:12.5px;font-weight:600}
.error:empty{display:none}
.pop .error{padding:0 12px 8px}
.cardrow{position:relative}
.nowrap{white-space:nowrap}
.label{font-weight:700;margin:0}
.danger.solid{background:linear-gradient(#ff7a6a,var(--rust) 60%,var(--rust-deep));color:#fff;border-color:#3e0d07;box-shadow:inset 0 1px 0 rgba(255,255,255,.35),0 0 10px var(--rustglow)}
a.button{display:inline-block;justify-self:start;text-decoration:none;border:1px solid #5e3500;border-radius:4px;padding:7px 13px;font-weight:600;font-size:13px}
a.button.primary{color:var(--on-accent)}
button.client{display:grid;width:100%;text-align:left;font-weight:700}
ol.plain{margin:0;padding-left:20px;display:grid;gap:6px}
.field select,.field textarea{border:1px solid var(--edge);border-radius:4px;padding:8px 10px;background:linear-gradient(var(--well),var(--well-hi));box-shadow:inset 0 1px 3px var(--shadow);color:var(--ink)}
.field textarea{min-height:76px;resize:vertical;font-family:ui-monospace,Menlo,monospace;font-size:12px}
.guide-wrap{display:grid;gap:12px}
.guide-wrap .link{font-size:12.5px;position:static;padding:0;box-shadow:none;background:none;border:0}
header.top .theme{font-size:15px;line-height:1}.top nav .link{white-space:nowrap}
.disclosure{margin:18px 0 0;padding:10px 14px;border:1px solid var(--edge);border-radius:5px;background:rgba(0,0,0,.14);box-shadow:inset 0 1px 4px var(--shadow);font-size:12.5px;color:var(--muted)}
.disclosure summary{cursor:pointer;font-weight:700;color:var(--ink);letter-spacing:.8px;text-transform:uppercase;font-size:11px}
.disclosure ul{margin:8px 0 2px;padding-left:18px;display:grid;gap:4px}
footer{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
.login{max-width:440px;margin:56px auto;display:grid;gap:14px}
.login h1{font-size:15px}
.login form{display:grid;gap:10px;padding:20px;border:1px solid var(--edge);border-radius:6px;background:linear-gradient(var(--panel),var(--panel-lo));box-shadow:inset 0 1px 0 var(--bevel),0 8px 22px var(--shadow)}
.login label{font-weight:700}
.login input{border:1px solid var(--edge);border-radius:4px;padding:9px 10px;background:linear-gradient(var(--well),var(--well-hi));box-shadow:inset 0 1px 3px var(--shadow)}
[aria-busy="true"] #board-area:empty{min-height:260px;border:1px solid var(--edge);border-radius:6px;background:var(--panel-lo)}
.pop-b{max-height:62vh;overflow:auto}
.tog select{grid-column:2;margin-top:4px;border:1px solid var(--edge);border-radius:4px;padding:4px 8px;background:linear-gradient(var(--well),var(--well-hi));color:var(--ink);font-size:12px}
.actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;align-items:center}
`;

export const dashboardScript = String.raw`
const $ = (id) => document.getElementById(id);
const W = typeof window === 'undefined' ? {} : window;
const CAPS = ['read','chat_read','calendar_read','draft','organize','send'];
const CAP = {
  read:{L:'R',name:'Read',desc:'Read mail that passes this inbox’s filter. What it reads reaches the assistant’s AI provider.'},
  chat_read:{L:'C',name:'Chat read',desc:'Experimental. Tested with a synthetic Google provider. Read Google Chat spaces and messages for this Google account. Separate from mail access, with the same sensitive-content filter.'},
  calendar_read:{L:'K',name:'Calendar read',desc:'Experimental. Tested with a synthetic Google provider. Read events and free/busy times from this Google account’s calendars, with the same sensitive-content filter. Separate from mail access.'},
  draft:{L:'D',name:'Draft',desc:'Experimental. Tested with a synthetic Gmail provider. Write plain-text drafts. Can’t send them or edit existing drafts.'},
  organize:{L:'O',name:'Organise',desc:'Experimental. Tested with a synthetic Gmail provider. Labels, archive and read/unread on visible mail. Never trashes or deletes.'},
  send:{L:'S',name:'Send',desc:'Experimental. Tested with a synthetic Gmail provider. Send email as you within this assistant’s mail policy. Mailroom can’t recall a sent email and never retries automatically. If a send is uncertain, check Gmail.'}};
const APPS = {
  vscode:{name:'VS Code',d:'Streamable HTTP with a password prompt for the key.',ok:true},
  claudecode:{name:'Claude Code',d:'Remote MCP server with a header.',ok:true},
  cursor:{name:'Cursor',d:'mcp.json with a header.',ok:true},
  t3code:{name:'T3 Code',d:'Add Mailroom as a remote MCP server in the agent T3 Code runs.',ok:true},
  other:{name:'Other MCP client',d:'Any app with Streamable HTTP and a custom header.',ok:true},
  claudeai:{name:'Claude.ai / Claude Desktop connector',d:'Needs a browser sign-in (OAuth). Not supported yet.',ok:false},
  chatgpt:{name:'ChatGPT connector',d:'Needs a browser sign-in (OAuth). Not supported yet.',ok:false}};
const pastDisclosure = 'This stops future access through Mailroom. It can’t recall mail already returned or stop onward sharing through other tools.';
let stale = false, oauthPending = false, state, csrf = '', busy = false, networkInterrupted = false, armed = null, pending = null, drag = null, pop = null, connect = null, poll = null, lastPointer = 0, hot = null;
let view = (W.innerWidth || 1200) <= 700 ? 'grid' : 'wire';
const friendly = {connection_wrong_account_connected:'A different connected inbox was selected at Google. Nothing changed here. Its Google consent was not revoked; review that account separately, then try again with the intended inbox.',provider_conflict:'That email address is already connected through another provider. Disconnect it first.',invalid_imap_config:'Check the IMAP host, port, email address and app password, then try again.',imap_auth_failed:'IMAP sign-in failed. Check the username and app password on your mail server.',imap_connection_failed:'Couldn’t reach the IMAP server over TLS. Check the host, port and server settings.',unauthorized:'Your owner session has ended. Sign in again.',rate_limited:'Too many requests. Wait a minute and try again.',invalid_or_duplicate_name:'Use a unique name with letters, numbers, spaces, dots or hyphens.',last_client_required:'Keep at least one assistant connected so Mailroom can restart. Connect a replacement first.',connection_failed_start_again:'The connection couldn’t be completed. No assistant got new access. Start again and paste the full address from the final localhost page.',connection_expired:'This sign-in has expired. Start again.',csrf_required:'Reload this page before trying again.',capability_unavailable:'That permission isn’t allowed on this inbox yet.',invalid_grant:'That assistant or inbox no longer exists. The page has been refreshed.',invalid_client_config:'Enter a positive whole number for the hourly limit and exact domain names such as example.com.'};
const actionNames = {list_mailboxes:'Listed inboxes',search:'Searched mail',get_thread:'Read a conversation',get_message:'Read a message',get_attachment:'Read an attachment',inbox_report:'Requested an inbox report',list_calendars:'Listed calendars',list_events:'Listed calendar events',get_event:'Read a calendar event',free_busy:'Checked free/busy times',list_chat_spaces:'Listed Chat spaces',list_chat_messages:'Listed Chat messages',get_chat_thread:'Read a Chat thread',create_draft:'Requested a draft',send_email:'Requested an email send',organize_message:'Requested mail organisation','owner.client_create':'Connected an assistant','owner.client_config':'Changed an assistant’s mail policy','owner.client_revoke':'Disconnected an assistant','owner.grant_add':'Gave a permission','owner.grant_remove':'Removed a permission','owner.grants_remove_all':'Unplugged a cable','owner.capability_ceiling':'Changed inbox permissions','owner.filter_change':'Changed the sensitive-mail filter','owner.mailbox_disconnect':'Disconnected an inbox','owner.mailbox_connect':'Connected an inbox'};
const ALIASES = {owner:'Owner'};
const alias = (name) => Object.hasOwn(ALIASES, name) ? ALIASES[name] : name;
const when = (value) => value ? new Date(value).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}) : 'never';
const words = (a) => a.length < 2 ? a.join('') : a.slice(0,-1).join(', ') + ' and ' + a[a.length-1];
const providerLabel = (p) => p === 'imap' ? 'IMAP' : p === 'microsoft' ? 'Outlook' : 'Gmail';
const readOnlyProvider = (p) => p === 'imap' || p === 'microsoft';
const ceiling = (m) => m.capabilities || ['read'];
const consent = (m) => m.providerCapabilities || ['read'];
const usable = (m, cap) => ceiling(m).includes(cap) && consent(m).includes(cap);
const capNames = (caps) => caps.length ? caps.map(cap => CAP[cap].name).join(', ') : 'None';
const assistants = () => state.clients.filter(c => !c.revokedAt).sort((a,b) => alias(a.name).localeCompare(alias(b.name)));
const inboxes = () => [...state.mailboxes].sort((a,b) => a.address.localeCompare(b.address));
const inbox = (id) => state.mailboxes.find(m => m.id === id);
const asst = (id) => assistants().find(c => c.id === id);
const has = (c, m, cap) => state.grants.some(g => g.clientId === c && g.mailboxId === m && (g.capability || 'read') === cap);
const capsOf = (c, m) => CAPS.filter(cap => has(c, m, cap));
const effectiveCaps = (cId, mId) => { const m = inbox(mId); return m ? capsOf(cId, mId).filter(cap => usable(m, cap)) : []; };
const agentOf = (c) => typeof c?.agent === 'string' && c.agent.trim() ? c.agent.trim() : null;
const identityMeta = (c) => [c?.runtime, c?.device].filter(Boolean).join(' · ');
const surfaceDesc = (c) => { const meta = identityMeta(c); return meta ? alias(c.name) + ' (' + meta + ')' : alias(c.name); };
const agentGroups = () => {
  const map = new Map();
  for (const a of assistants()) {
    const g = agentOf(a); if (!g) continue;
    if (!map.has(g)) map.set(g, []);
    map.get(g).push(a);
  }
  return new Map([...map.entries()].sort((x, y) => x[0].localeCompare(y[0])));
};
const agentMembers = (name) => assistants().filter(a => agentOf(a) === name);
const boardEntries = () => {
  const groups = [...agentGroups().entries()].map(([agent, members]) => ({kind:'agent', key:'agent:' + agent, label:agent, agent, members}));
  const solos = assistants().filter(a => !agentOf(a)).map(client => ({kind:'client', key:client.id, label:alias(client.name), client, members:[client]}));
  return [...groups, ...solos].sort((x, y) => x.label.localeCompare(y.label));
};
const entryByKey = (key) => boardEntries().find(e => e.key === key);
const entryCapsAny = (entry, mId) => CAPS.filter(cap => entry.members.some(c => has(c.id, mId, cap)));
const entryCapsAll = (entry, mId) => CAPS.filter(cap => entry.members.every(c => has(c.id, mId, cap)));
const entryHasAny = (key, mId) => { const e = entryByKey(key); return e ? entryCapsAny(e, mId).length > 0 : false; };
const pairs = () => { const o = []; for (const a of assistants()) for (const m of inboxes()) if (capsOf(a.id, m.id).length) o.push([a.id, m.id]); return o; };
const boardPairs = () => { const o = []; for (const e of boardEntries()) for (const m of inboxes()) if (entryCapsAny(e, m.id).length) o.push([e.key, m.id]); return o; };
const later = (fn) => (W.requestAnimationFrame ? W.requestAnimationFrame(fn) : queueMicrotask(fn));

function h(tag, props, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v; else if (k === 'data') Object.assign(n.dataset, v);
    else if (['type','value','id','checked','selected','disabled','tabIndex','htmlFor','name','placeholder','maxLength','autocomplete','spellcheck','href','target','rel','hidden'].includes(k) || k.startsWith('on')) n[k] = v;
    else n.setAttribute(k, String(v));
  }
  for (const kid of kids.flat()) { if (kid === undefined || kid === null || kid === false) continue; n.append(typeof kid === 'string' ? h('span', {text: kid}) : kid); }
  return n;
}
const btn = (label, fn, cls, extra) => h('button', Object.assign({type:'button', class:cls, text:label, onclick:() => run(fn)}, extra || {}));
const svg = (tag, attrs) => { const n = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v)); return n; };
function capLetters(onCaps, mId, mini) {
  const m = inbox(mId);
  return h('span', {class:'letters' + (mini ? ' mini' : ''), 'aria-hidden':'true'}, CAPS.filter(cap => !mini || onCaps.includes(cap)).map(cap => { const on = onCaps.includes(cap); return h('span', {class:'L' + (on ? ' on' : '') + (cap === 'send' ? ' s' : '') + (!on && !usable(m, cap) ? ' na' : ''), text:CAP[cap].L}); }));
}
function letters(cId, mId, mini) { return capLetters(capsOf(cId, mId), mId, mini); }
function say(value) { $('announcement').textContent = value; }
function toast(value) { const t = $('toast'); t.textContent = value; t.hidden = false; say(value); if (W.setTimeout) { W.clearTimeout?.(toast.timer); toast.timer = W.setTimeout(() => { t.hidden = true; }, 4000); } }
function message(value, error) { $('message').textContent = value; $('message').className = 'message' + (error ? ' error' : ''); $('message').hidden = !value; }
/** Clients that list tools once at startup keep the old catalogue until they list again. */
function reloadHint(names) { const who = words(names.filter(Boolean)); return who ? 'Restart or reconnect ' + who + ' to pick up new tools.' : ''; }
function noteReload(names) { const hint = reloadHint(names); if (hint) message(hint); return hint; }

async function api(path, body) {
  let response;
  try { response = await fetch('/owner/api/' + path, {method: body === undefined ? 'GET' : 'POST', headers: body === undefined ? {} : {'content-type':'application/json','x-mailroom-csrf':csrf}, body: body === undefined ? undefined : JSON.stringify(body)}); }
  catch { networkInterrupted = true; renderNotices(); throw new Error('Connection interrupted. Check your connection, then refresh.'); }
  const data = await response.json();
  if (!response.ok) { if (response.status === 401 && path !== 'login') location.reload(); throw new Error((path === 'login' && data.error === 'unauthorized' ? 'That sign-in key wasn’t recognised. Check it and try again.' : Object.hasOwn(friendly, data.error) ? friendly[data.error] : '') || 'That request couldn’t be completed. Try again.'); }
  return data;
}
async function run(fn) {
  if (busy) return; busy = true; $('dashboard')?.setAttribute('aria-busy', 'true');
  try { await fn(); }
  catch (e) { const target = $('modal')?.open ? $('modal-error') : $('drawer')?.open ? $('drawer-error') : pop ? $('pop-error') : null; if (target) target.textContent = e.message; else message(e.message, true); }
  finally { busy = false; $('dashboard')?.setAttribute('aria-busy', 'false'); }
}
async function refresh() {
  state = await api('state'); csrf = state.csrf;
  if (networkInterrupted || stale) { networkInterrupted = false; stale = false; message(''); }
  if (armed && !entryByKey(armed)) armed = null;
  render();
  if (connect && connect.step === 3 && !connect.done && state.clients.some(c => c.id === connect.id && c.lastUsedAt)) { connect.done = true; drawConnect(); }
}

/* ---------- top of page ---------- */
function renderNotices() {
  const n = $('notices'); n.replaceChildren();
  if (networkInterrupted || stale) { n.append(h('span', {class:'notice warn', text:(networkInterrupted ? 'Connection interrupted' : 'Couldn’t reload') + ' · last shown state may be out of date'})); return; }
  if (!state) { n.append(h('span', {class:'notice', text:'Loading…'})); return; }
  const senders = assistants().filter(a => state.mailboxes.some(m => has(a.id, m.id, 'send')));
  const off = inboxes().filter(m => !m.filterEnabled);
  if (!state.grants.some(g => asst(g.clientId) && inbox(g.mailboxId))) n.append(h('span', {class:'notice ok', text:'Nothing passes yet'}));
  else if (!senders.length && !off.length) n.append(h('span', {class:'notice ok', text:'All clear · no sending, filters on'}));
  if (senders.length) n.append(h('span', {class:'notice send', text:words(senders.map(a => alias(a.name))) + ' can send email'}));
  for (const m of off) n.append(h('span', {class:'notice warn', text:'Filter off: ' + m.address}));
}
function renderSetup() {
  const any = pairs().length > 0, s1 = state.mailboxes.length > 0, s2 = assistants().length > 0, el = $('setup');
  el.hidden = any; el.replaceChildren();
  if (any) return;
  el.append(h('ol', {}, h('li', {class:s1 ? 'done' : 'next', text:'Connect an inbox'}), h('li', {class:s2 ? 'done' : (s1 ? 'next' : ''), text:'Connect an assistant'}), h('li', {class:s1 && s2 ? 'next' : '', text:view === 'wire' ? 'Drag a cable from an assistant to an inbox' : 'Click a slot to give access'})));
}
function render() {
  closePop(false);
  $('view-wire').setAttribute('aria-pressed', String(view === 'wire'));
  $('view-grid').setAttribute('aria-pressed', String(view === 'grid'));
  renderNotices(); renderSetup();
  const area = $('board-area'); area.replaceChildren(view === 'wire' ? wireView() : gridView());
  if (view === 'wire') later(layoutWires); else later(fitGrid);
  $('updated').textContent = 'Updated ' + when(new Date().toISOString());
}

/* ---------- grid ---------- */
function fitGrid() { const r = $('rack-scroll'); if (r && r.scrollWidth !== undefined) r.classList.toggle('over', r.scrollWidth > r.clientWidth + 1); }
function gridView() {
  const ms = inboxes(), entries = boardEntries();
  const table = h('table', {class:'rack'}, h('caption', {class:'visually-hidden', text:'Access grid: assistants by inboxes'}));
  if (table.style) table.style.width = (216 + 200 * (ms.length + 1)) + 'px';
  const head = h('tr', {}, h('th', {class:'corner', scope:'col', text:'Assistant ↓ · Inbox →'}));
  for (const m of ms) head.append(h('th', {scope:'col'}, h('button', {type:'button', class:'colhead' + (m.filterEnabled ? '' : ' f'), title:m.address, onclick:() => run(async () => inboxPanel(m.id))}, h('span', {class:'addr', text:m.address}), h('span', {class:'sub' + (m.filterEnabled ? '' : ' warn'), text:(m.filterEnabled ? 'Filter on' : '⚠ Filter off') + ' · settings ›'}))));
  head.append(h('th', {scope:'col'}, btn('+ Connect inbox', async () => addInbox(), 'ghost')));
  const body = h('tbody');
  for (const e of entries) {
    const openEntry = () => e.kind === 'agent' ? agentPanel(e.agent) : asstPanel(e.client.id);
    const row = h('tr', {}, h('th', {scope:'row'}, h('button', {type:'button', class:'rowhead', onclick:() => run(async () => openEntry())}, h('b', {text:e.label}), entryStatusChip(e))));
    for (const m of ms) {
      const any = entryCapsAny(e, m.id), all = entryCapsAll(e, m.id);
      const label = !any.length ? 'No access' : (e.kind === 'agent' && any.length !== all.length ? words(any.map(x => CAP[x].name)) + ' (varies by surface)' : words(any.map(x => CAP[x].name)));
      const slot = h('button', {type:'button', class:'slot ' + (any.length ? 'has' : 'empty') + (any.includes('send') ? ' sending' : ''), data:{slot:e.key + '|' + m.id}, 'aria-label':e.label + ' on ' + m.address + ': ' + label + '. Edit'}, capLetters(any, m.id), h('span', {class:'state', text:label}));
      slot.onclick = () => run(async () => { if (pop && pop.anchor === slot) return closePop(); if (e.kind === 'agent') openGroupPop(e.agent, m.id, slot); else openPop(e.client.id, m.id, slot); });
      row.append(h('td', {}, slot));
    }
    row.append(h('td')); body.append(row);
  }
  body.append(h('tr', {}, h('th', {scope:'row'}, btn('+ Connect assistant', async () => connectFlow(), 'ghost'))));
  table.append(h('thead', {}, head), body);
  return h('div', {class:'rack-wrap'}, h('div', {class:'rack-scroll', id:'rack-scroll'}, table));
}
function statusChip(a) {
  return a.lastUsedAt ? h('span', {class:'sub', text:'Last request ' + when(a.lastUsedAt)}) : h('span', {class:'status wait'}, h('span', {class:'dot'}), 'Waiting for first request');
}
function entryStatusChip(e) {
  if (e.kind === 'client') return statusChip(e.client);
  const n = e.members.length, live = e.members.filter(c => c.lastUsedAt).length;
  const surfaces = n + (n === 1 ? ' surface' : ' surfaces');
  return live ? h('span', {class:'sub', text:surfaces + ' · ' + live + ' connected'}) : h('span', {class:'status wait'}, h('span', {class:'dot'}), surfaces + ' · waiting');
}

/* ---------- wiring ---------- */
function wireView() {
  const ms = inboxes(), entries = boardEntries(), armedEntry = armed ? entryByKey(armed) : null;
  const hint = armedEntry ? 'Now click an inbox to wire ' + armedEntry.label + ' · Esc to cancel' : (entries.length && ms.length ? 'Drag from an assistant’s plug to an inbox socket. Click a cable tag to change it.' : '');
  const board = h('div', {class:'board' + (armed ? ' arming' : ''), id:'board'});
  board.append(svg('svg', {id:'cables', 'aria-hidden':'true'}), h('div', {class:'hint', id:'hint', text:hint}));
  const left = h('div', {class:'col left'}, h('h2', {text:'Assistants'}));
  for (const e of entries) {
    const openEntry = () => e.kind === 'agent' ? agentPanel(e.agent) : asstPanel(e.client.id);
    const card = h('button', {type:'button', class:'card' + (armed === e.key ? ' armed' : ''), data:{hlA:e.key}, onclick:() => run(async () => openEntry())}, h('b', {text:e.label}), entryStatusChip(e));
    const plug = h('button', {type:'button', class:'sock', data:{plug:e.key, hlA:e.key}, 'aria-label':(armed === e.key ? 'Cancel wiring ' : 'Wire ') + e.label + ' to an inbox', 'aria-pressed':String(armed === e.key)});
    plug.onclick = () => { if (Date.now() - lastPointer < 400) return; armed = armed === e.key ? null : e.key; render(); if (armed) later(() => board.ownerDocument && document.querySelector('[data-socket]')?.focus()); };
    plug.addEventListener('pointerdown', (ev) => startDrag(ev, e.key, plug));
    left.append(h('div', {class:'cardrow'}, card, plug));
  }
  left.append(btn('+ Connect assistant', async () => connectFlow(), 'ghost'));
  const right = h('div', {class:'col right'}, h('h2', {text:'Inboxes'}));
  for (const m of ms) {
    const allowed = ceiling(m).filter(c => consent(m).includes(c));
    const sock = h('button', {type:'button', class:'sock', data:{socket:m.id, hlI:m.id}, 'aria-label':(armed ? 'Wire to ' : 'Socket for ') + m.address});
    sock.onclick = () => run(async () => { if (armed) return wire(armed, m.id); toast('Drag from an assistant’s plug to this socket, or click a plug first.'); });
    const card = h('button', {type:'button', class:'card', data:{hlI:m.id, inbox:m.id}, title:m.address}, h('b', {text:m.address}), h('span', {class:'sub' + (m.filterEnabled ? '' : ' warn'), text:(m.filterEnabled ? 'Filter on' : '⚠ Filter off') + ' · ' + providerLabel(m.provider) + ' · allows ' + allowed.map(c => CAP[c].L).join(' ')}));
    card.onclick = () => run(async () => { if (armed) return wire(armed, m.id); inboxPanel(m.id); });
    right.append(h('div', {class:'cardrow'}, sock, card));
  }
  right.append(btn('+ Connect inbox', async () => addInbox(), 'ghost'));
  board.append(left, h('div', {id:'jacks', 'aria-label':'Connections', role:'group'}), right);
  board.addEventListener('pointerover', (e) => { if (drag || armed) return; const t = hlTarget(e.target); highlight(t && t.a, t && t.i); });
  board.addEventListener('pointerleave', () => highlight());
  board.addEventListener('focusin', (e) => { if (armed) return; const t = hlTarget(e.target); highlight(t && t.a, t && t.i); });
  return board;
}
function hlTarget(node) { for (let n = node; n; n = n.parentElement) { if (n.dataset && (n.dataset.hlA || n.dataset.hlI)) return {a:n.dataset.hlA, i:n.dataset.hlI}; if (n.id === 'board') return; } }
function center(el, base) { const r = el.getBoundingClientRect(); return {x:r.left + r.width / 2 - base.left, y:r.top + r.height / 2 - base.top}; }
function curve(a, b) { const dx = Math.max(30, (b.x - a.x) * .5), s = Math.min(70, 12 + Math.hypot(b.x - a.x, b.y - a.y) * .16); return 'M' + a.x + ',' + a.y + ' C' + (a.x + dx) + ',' + (a.y + s) + ' ' + (b.x - dx) + ',' + (b.y + s) + ' ' + b.x + ',' + b.y; }
function find(attr, value) { return [...document.querySelectorAll('[data-' + attr + ']')].find(n => n.dataset[attr] === value); }
function layoutWires() {
  const board = $('board'); if (!board) return;
  const base = board.getBoundingClientRect(), cables = $('cables'), jacks = $('jacks'), mid = base.width / 2;
  const items = boardPairs().map(([aId, iId]) => { const p = find('plug', aId), s = find('socket', iId); if (!p || !s) return null; const a = center(p, base), b = center(s, base); return {aId, iId, a, b, y:(a.y + b.y) / 2}; }).filter(Boolean).sort((p, q) => p.y - q.y);
  const gap = (W.innerWidth || 1200) <= 700 ? 30 : 36; let last = -1e9;
  for (const it of items) { it.y = Math.max(it.y, last + gap, 46); last = it.y; }
  if (board.style) board.style.minHeight = items.length ? Math.max(260, last + 40) + 'px' : '';
  cables.replaceChildren(); jacks.replaceChildren();
  for (const it of items) {
    const e = entryByKey(it.aId), m = inbox(it.iId); if (!e || !m) continue;
    const c = entryCapsAny(e, it.iId), send = c.includes('send');
    const jack = h('button', {type:'button', class:'jack' + (send ? ' s' : ''), data:{slot:it.aId + '|' + it.iId, hlA:it.aId, hlI:it.iId}, 'aria-label':e.label + ' to ' + m.address + ': ' + c.map(x => CAP[x].name).join(', ') + '. Edit'}, capLetters(c, it.iId, true));
    jack.onclick = () => run(async () => { if (pop && pop.anchor === jack) return closePop(); if (e.kind === 'agent') openGroupPop(e.agent, it.iId, jack); else openPop(e.client.id, it.iId, jack); });
    jacks.append(jack);
    const w = jack.offsetWidth || 60, hh = jack.offsetHeight || 28;
    if (jack.style) { jack.style.left = (mid - w / 2) + 'px'; jack.style.top = (it.y - hh / 2) + 'px'; }
    const d = curve(it.a, {x:mid - w / 2, y:it.y}) + ' ' + curve({x:mid + w / 2, y:it.y}, it.b);
    const tag = {'data-a':it.aId, 'data-i':it.iId};
    cables.append(svg('path', Object.assign({class:'cable shadow', transform:'translate(0,5)', d}, tag)), svg('path', Object.assign({class:'cable' + (send ? ' s' : '') + (m.filterEnabled ? '' : ' f'), d}, tag)));
    if (!m.filterEnabled) cables.append(svg('path', Object.assign({class:'cable stripe', d}, tag)));
    cables.append(svg('path', Object.assign({class:'cable shine', transform:'translate(0,-1.6)', d}, tag)));
  }
  for (const s of document.querySelectorAll('[data-plug],[data-socket]')) {
    const k = s.dataset.plug || s.dataset.socket, mine = items.filter(it => it.aId === k || it.iId === k);
    s.classList.toggle('plugged', mine.length > 0); s.classList.toggle('s', mine.some(it => { const e = entryByKey(it.aId); return e && entryCapsAny(e, it.iId).includes('send'); }));
  }
  const dashed = (a, b) => cables.append(svg('path', {class:'cable pending', d:curve(a, b)}));
  if (pending) { const p = find('plug', pending.aId), s = find('socket', pending.iId); if (p && s) dashed(center(p, base), center(s, base)); }
  if (drag && drag.moved) dashed(drag.from, drag.to);
  if (hot) highlight(hot.a, hot.i);
}
function highlight(aId, iId) {
  const b = $('board'); if (!b) return;
  hot = aId || iId ? {a:aId, i:iId} : null;
  b.classList.toggle('dim', Boolean(hot));
  for (const e of [...b.querySelectorAll('[data-a]'), ...b.querySelectorAll('[data-hl-a]'), ...b.querySelectorAll('[data-hl-i]')]) {
    if (!hot) { e.classList.toggle('hot', false); continue; }
    const ea = e.dataset.a || e.dataset.hlA, ei = e.dataset.i || e.dataset.hlI; let on;
    if (ea && ei) on = (!aId || ea === aId) && (!iId || ei === iId);
    else if (ea) on = aId ? ea === aId : entryHasAny(ea, iId);
    else on = iId ? ei === iId : entryHasAny(aId, ei);
    e.classList.toggle('hot', on);
  }
}
function startDrag(e, aId, plug) {
  const board = $('board'); if (!board || e.button > 0) return; e.preventDefault?.();
  const base = board.getBoundingClientRect(), from = center(plug, base);
  drag = {aId, from, to:from, sx:e.clientX, sy:e.clientY, moved:false}; plug.setPointerCapture?.(e.pointerId); highlight();
}
function moveDrag(e) { if (!drag) return; const base = $('board').getBoundingClientRect(); if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 6) drag.moved = true; drag.to = {x:e.clientX - base.left, y:e.clientY - base.top}; layoutWires(); }
function endDrag(e) {
  if (!drag) return; const d = drag; drag = null; lastPointer = Date.now();
  if (!d.moved) { armed = armed === d.aId ? null : d.aId; render(); if (armed) later(() => document.querySelector('[data-socket]')?.focus()); return; }
  let el = document.elementFromPoint?.(e.clientX, e.clientY); while (el && !(el.dataset && (el.dataset.socket || el.dataset.inbox))) el = el.parentElement;
  layoutWires(); if (el) run(async () => wire(d.aId, el.dataset.socket || el.dataset.inbox)); else toast('Drop the cable on an inbox to wire it.');
}
function wire(aId, iId) {
  const e = entryByKey(aId); armed = null; if (!e) return render();
  const existing = entryCapsAny(e, iId).length; render();
  const open = (anchor) => e.kind === 'agent' ? openGroupPop(e.agent, iId, anchor) : openPop(e.client.id, iId, anchor);
  if (existing) return open(find('slot', aId + '|' + iId));
  pending = {aId, iId}; later(() => { layoutWires(); open(find('socket', iId)); });
}

/* ---------- cable editor ---------- */
function positionPop(p) {
  if ((W.innerWidth || 1200) > 700 && pop.anchor && p.style) { const r = pop.anchor.getBoundingClientRect(), w = p.offsetWidth || 360, ht = p.offsetHeight || 300, iw = W.innerWidth || 1200, ih = W.innerHeight || 800; let top = r.bottom + 8; if (top + ht > ih - 12) top = Math.max(12, r.top - ht - 8); p.style.left = Math.min(Math.max(12, r.left + r.width / 2 - w / 2), iw - w - 12) + 'px'; p.style.top = top + 'px'; }
}
function openPop(aId, iId, anchor, fromDrawer) { pop = {mode:'single', aId, iId, anchor, fromDrawer:fromDrawer || null, step:'edit', picked:capsOf(aId, iId), isNew:!capsOf(aId, iId).length}; drawPop(); }
function drawPop() {
  if (!pop) return;
  if (pop.mode === 'group') return drawGroupPop();
  const p = $('pop'), a = asst(pop.aId), m = inbox(pop.iId);
  if (!a || !m) return closePop(false);
  const cur = capsOf(pop.aId, pop.iId), add = pop.picked.filter(c => !cur.includes(c)), rem = cur.filter(c => !pop.picked.includes(c));
  const nextEffective = pop.picked.filter(cap => usable(m, cap));
  const body = h('div', {class:'pop-b'}), foot = h('div', {class:'pop-f'});
  if (pop.step === 'edit') {
    if (pop.isNew) body.append(h('p', {class:'small muted', text:'New cable. Pick what ' + alias(a.name) + ' may do here. Nothing is ticked by default.'}));
    for (const cap of CAPS) {
      const ok = usable(m, cap), on = pop.picked.includes(cap);
      const input = h('input', {type:'checkbox', value:cap, checked:on, disabled:!ok && !on, id:'cap-' + cap});
      input.onchange = () => { pop.picked = CAPS.filter(x => x === cap ? input.checked : pop.picked.includes(x)); drawPop(); $('cap-' + cap)?.focus(); };
      const row = h('label', {class:'tog' + (cap === 'send' ? ' s' : '') + (on ? ' on' : '') + (ok || on ? '' : ' na'), htmlFor:'cap-' + cap}, input, h('span', {class:'n', text:CAP[cap].L + ' · ' + CAP[cap].name}), h('span', {class:'d', text:CAP[cap].desc}));
      if (!ok) row.append(h('span', {class:'b'}, m.address.split('@')[0] + (readOnlyProvider(m.provider) ? ' is a read-only ' + providerLabel(m.provider) + ' inbox. ' : ' doesn’t allow this yet. '), btn('Inbox settings', async () => inboxPanel(m.id), 'link')));
      body.append(row);
    }
    if (add.length || rem.length) {
      const preview = h('div', {class:'box', data:{preview:'1'}},
        h('h3', {text:'Preview changes'}),
        h('p', {class:'small muted', text:'Affects only ' + surfaceDesc(a) + ' on ' + m.address + '. Sibling connections stay unchanged.'}),
        add.length ? line(h('span', {text:'Add'}), h('span', {text:capNames(add)})) : null,
        rem.length ? line(h('span', {text:'Remove'}), h('span', {text:capNames(rem)})) : null,
        line(h('span', {text:'Effective after save'}), h('b', {text:capNames(nextEffective)})));
      body.append(preview);
    }
    if (!m.filterEnabled) body.append(h('div', {class:'warnbox', text:'The filter is off on this inbox: login codes and password resets are visible.'}));
    if (!a.lastUsedAt) body.append(h('div', {class:'warnbox', text:alias(a.name) + ' hasn’t checked in yet. You can still wire it.'}));
    const parts = []; if (add.length) parts.push('give ' + words(add.map(c => CAP[c].name))); if (rem.length) parts.push('remove ' + words(rem.map(c => CAP[c].name)));
    let label = parts.length ? parts.join(', ').replace(/^./, s => s.toUpperCase()) : (pop.isNew ? 'Pick at least one' : 'No changes');
    const unplug = !pop.picked.length && cur.length; if (unplug) label = 'Unplug cable';
    foot.append(btn('Cancel', async () => closePop(), ''), btn(label, async () => { if (add.includes('send')) { pop.step = 'send'; return drawPop(); } await commitPop(); }, unplug ? 'danger' : 'primary', {id:'pop-save', disabled:!parts.length}));
  } else {
    body.append(h('div', {class:'sendwarn'}, h('b', {text:alias(a.name) + ' will be able to email anyone as you from ' + m.address + '.'}), h('span', {text:' Mailroom can’t recall a sent email. ' + pastDisclosure})), h('div', {class:'box', data:{preview:'1'}}, h('h3', {text:'Preview changes'}), line(h('span', {text:'Connection'}), h('span', {text:surfaceDesc(a)})), line(h('span', {text:'Effective after save'}), h('b', {text:capNames(nextEffective)}))));
    foot.append(btn('Back', async () => { pop.step = 'edit'; drawPop(); }, '', {id:'pop-back'}), btn('Yes, allow sending', async () => commitPop(), 'danger solid', {id:'pop-confirm'}));
  }
  p.replaceChildren(h('div', {class:'pop-h'}, h('div', {}, h('div', {class:'who', id:'pop-title', text:alias(a.name) + ' → ' + m.address}), h('div', {class:'small muted', text:'Only this cable changes.'})), btn('×', async () => closePop(), 'close', {'aria-label':'Close'})), body, h('p', {class:'error', id:'pop-error', role:'alert'}), foot);
  p.hidden = false;
  positionPop(p);
  (pop.step === 'send' ? $('pop-back') : [...p.querySelectorAll('input')].find(i => !i.disabled) || $('pop-save'))?.focus();
}
function closePop(refocus = true) { const p = $('pop'); if (!pop) { if (p) p.hidden = true; return; } const anchor = pop.anchor; pop = null; p.hidden = true; if (pending) { pending = null; if (view === 'wire') layoutWires(); } if (refocus && anchor?.isConnected) anchor.focus(); }
async function commitPop() {
  const {aId, iId, picked, fromDrawer} = pop, a = asst(aId), m = inbox(iId), cur = capsOf(aId, iId);
  const add = picked.filter(c => !cur.includes(c)), rem = cur.filter(c => !picked.includes(c));
  try {
    if (!picked.length) await api('grants/remove-all', {clientId:aId, mailboxId:iId});
    else { for (const cap of rem) await api('grant', {clientId:aId, mailboxId:iId, capability:cap, enabled:false}); for (const cap of add) await api('grant', {clientId:aId, mailboxId:iId, capability:cap, enabled:true}); }
  } catch (e) { pending = null; pop = null; $('pop').hidden = true; try { await refresh(); } catch { stale = true; renderNotices(); } throw new Error(e.message + ' Some changes may have been saved; the board shows what the server confirmed.'); }
  pending = null; pop = null; $('pop').hidden = true; await refresh();
  const freshAsst = asst(aId), freshInbox = inbox(iId);
  const confirmed = freshAsst && freshInbox ? effectiveCaps(aId, iId) : [];
  if (fromDrawer === 'asst' && freshAsst && freshInbox) {
    asstPanel(aId, {mailbox:freshInbox.address, items:[{name:surfaceDesc(freshAsst), effective:confirmed, changed:true}]});
  } else {
    const target = [...document.querySelectorAll('[data-slot]')].find(n => n.dataset.slot === aId + '|' + iId) || [...document.querySelectorAll('[data-plug]')].find(n => n.dataset.plug === aId); target?.focus();
  }
  const saved = 'Confirmed effective access for ' + alias(a.name) + ' on ' + m.address + ': ' + capNames(confirmed);
  const hint = noteReload([alias(a.name)]);
  toast(hint ? saved + '. ' + hint : saved);
}

/* ---------- shared agent permission editor ---------- */
function initialGroupCapState(targets, iId) {
  const map = Object.create(null);
  for (const cap of CAPS) {
    const count = targets.filter(id => has(id, iId, cap)).length;
    map[cap] = !targets.length || count === 0 ? 'off' : count === targets.length ? 'on' : 'keep';
  }
  return map;
}
function openGroupPop(agentName, iId, anchor, fromDrawer) {
  const members = agentMembers(agentName);
  if (!members.length || !inbox(iId)) return;
  const targets = members.map(c => c.id);
  pop = {mode:'group', agent:agentName, iId, anchor, fromDrawer:fromDrawer || null, step:'edit', targets, capState:initialGroupCapState(targets, iId), touched:new Set()};
  drawGroupPop();
}
function computeGroupPlan() {
  const members = agentMembers(pop.agent), m = inbox(pop.iId);
  if (!m) return [];
  return members.map(c => {
    const cur = capsOf(c.id, pop.iId), selected = pop.targets.includes(c.id);
    const next = !selected ? cur : CAPS.filter(cap => {
      const mode = pop.capState[cap];
      if (mode === 'keep') return cur.includes(cap);
      if (mode === 'on') return usable(m, cap) || cur.includes(cap);
      return false;
    });
    const add = next.filter(x => !cur.includes(x)), rem = cur.filter(x => !next.includes(x));
    const effective = next.filter(x => usable(m, x));
    return {client:c, cur, next, add, rem, effective, changed:add.length > 0 || rem.length > 0, selected};
  });
}
function drawGroupPop() {
  const p = $('pop'), members = agentMembers(pop.agent), m = inbox(pop.iId);
  if (!members.length || !m) return closePop(false);
  const plan = computeGroupPlan(), changed = plan.filter(x => x.changed), unchanged = plan.filter(x => !x.changed);
  const body = h('div', {class:'pop-b'}), foot = h('div', {class:'pop-f'});
  if (pop.step === 'edit') {
    const maxGrants = Math.max(0, ...members.map(c => capsOf(c.id, m.id).length));
    const surfs = h('div', {class:'box'}, h('h3', {text:'Apply to enrolled surfaces'}));
    for (const c of members) {
      const cur = capsOf(c.id, m.id), checked = pop.targets.includes(c.id);
      const narrower = maxGrants > 0 && cur.length < maxGrants;
      const input = h('input', {type:'checkbox', id:'gsurf-' + c.id, checked});
      input.onchange = () => {
        pop.targets = members.map(x => x.id).filter(id => id === c.id ? input.checked : pop.targets.includes(id));
        const fresh = initialGroupCapState(pop.targets, m.id);
        for (const cap of CAPS) if (!pop.touched.has(cap)) pop.capState[cap] = fresh[cap];
        drawGroupPop(); $('gsurf-' + c.id)?.focus();
      };
      surfs.append(h('label', {class:'tog', htmlFor:'gsurf-' + c.id}, input, h('span', {class:'n', text:surfaceDesc(c)}), h('span', {class:'d', text:'Current: ' + capNames(cur) + (narrower ? ' · narrower restriction' : '')})));
    }
    body.append(surfs);
    for (const cap of CAPS) {
      const ok = usable(m, cap), selectedCount = pop.targets.length, onCount = pop.targets.filter(id => has(id, m.id, cap)).length;
      const mixed = selectedCount > 1 && onCount > 0 && onCount < selectedCount;
      const mode = pop.capState[cap];
      if (mixed || mode === 'keep') {
        const sel = h('select', {id:'gcap-' + cap, 'aria-label':CAP[cap].name + ' across selected surfaces'},
          h('option', {value:'keep', selected:mode === 'keep', text:'Keep per-surface (' + onCount + ' of ' + selectedCount + ' selected)'}),
          h('option', {value:'on', selected:mode === 'on', disabled:!ok, text:'Grant to all selected'}),
          h('option', {value:'off', selected:mode === 'off', text:'Remove from all selected'}));
        sel.value = mode;
        sel.onchange = () => { pop.touched.add(cap); pop.capState[cap] = sel.value; drawGroupPop(); $('gcap-' + cap)?.focus(); };
        const row = h('div', {class:'tog' + (cap === 'send' ? ' s' : '') + (ok ? '' : ' na')}, h('span', {class:'L' + (onCount ? ' on' : ''), text:CAP[cap].L}), h('span', {class:'n', text:CAP[cap].L + ' · ' + CAP[cap].name}), h('span', {class:'d', text:CAP[cap].desc}), sel);
        if (!ok) row.append(h('span', {class:'b'}, m.address.split('@')[0] + (readOnlyProvider(m.provider) ? ' is a read-only ' + providerLabel(m.provider) + ' inbox. ' : ' doesn’t allow this yet. '), btn('Inbox settings', async () => inboxPanel(m.id), 'link')));
        body.append(row);
      } else {
        const on = mode === 'on';
        const input = h('input', {type:'checkbox', value:cap, checked:on, disabled:(!ok && !on) || !selectedCount, id:'gcap-' + cap});
        input.onchange = () => { pop.touched.add(cap); pop.capState[cap] = input.checked ? 'on' : 'off'; drawGroupPop(); $('gcap-' + cap)?.focus(); };
        const row = h('label', {class:'tog' + (cap === 'send' ? ' s' : '') + (on ? ' on' : '') + (ok || on ? '' : ' na'), htmlFor:'gcap-' + cap}, input, h('span', {class:'n', text:CAP[cap].L + ' · ' + CAP[cap].name}), h('span', {class:'d', text:CAP[cap].desc}));
        if (!ok) row.append(h('span', {class:'b'}, m.address.split('@')[0] + (readOnlyProvider(m.provider) ? ' is a read-only ' + providerLabel(m.provider) + ' inbox. ' : ' doesn’t allow this yet. '), btn('Inbox settings', async () => inboxPanel(m.id), 'link')));
        body.append(row);
      }
    }
    body.append(h('p', {class:'small muted', text:changed.length + ' of ' + members.length + ' enrolled ' + (members.length === 1 ? 'surface' : 'surfaces') + ' will change. Unrelated harnesses stay unchanged.'}));
    foot.append(btn('Cancel', async () => closePop(), ''), btn(changed.length ? 'Preview changes' : 'No changes', async () => { pop.step = 'preview'; drawGroupPop(); }, 'primary', {id:'pop-save', disabled:!changed.length}));
  } else {
    const addsSend = changed.some(x => x.add.includes('send'));
    if (addsSend) body.append(h('div', {class:'sendwarn'}, h('b', {text:words(changed.filter(x => x.add.includes('send')).map(x => alias(x.client.name))) + ' will be able to email anyone as you from ' + m.address + '.'}), h('span', {text:' Mailroom can’t recall a sent email. ' + pastDisclosure})));
    const boxEl = h('div', {class:'box', data:{preview:'1'}}, h('h3', {text:'Preview changes'}), h('p', {class:'small muted', text:'Only the listed ' + pop.agent + ' connections change on ' + m.address + '. Unrelated harnesses stay unchanged.'}));
    for (const item of changed) {
      const diff = []; if (item.add.length) diff.push('Add ' + capNames(item.add)); if (item.rem.length) diff.push('Remove ' + capNames(item.rem));
      boxEl.append(line(h('span', {}, h('b', {text:surfaceDesc(item.client)}), h('br'), h('span', {class:'small muted', text:diff.join(' · ')})), h('span', {class:'small', text:'Effective: ' + capNames(item.effective)})));
    }
    for (const item of unchanged) {
      boxEl.append(line(h('span', {}, h('b', {text:surfaceDesc(item.client)}), h('br'), h('span', {class:'small muted', text:'Unchanged'})), h('span', {class:'small muted', text:'Effective: ' + capNames(item.effective)})));
    }
    body.append(boxEl);
    foot.append(btn('Back', async () => { pop.step = 'edit'; drawGroupPop(); }, '', {id:'pop-back'}), btn('Confirm and save', async () => commitGroupPop(), addsSend ? 'danger solid' : 'primary', {id:'pop-confirm'}));
  }
  p.replaceChildren(h('div', {class:'pop-h'}, h('div', {}, h('div', {class:'who', id:'pop-title', text:pop.agent + ' → ' + m.address}), h('div', {class:'small muted', text:'Shared agent controls · preview before saving.'})), btn('×', async () => closePop(), 'close', {'aria-label':'Close'})), body, h('p', {class:'error', id:'pop-error', role:'alert'}), foot);
  p.hidden = false;
  positionPop(p);
  (pop.step === 'preview' ? $('pop-back') : $('pop-save'))?.focus();
}
async function commitGroupPop() {
  const {agent:agentName, iId} = pop, m = inbox(iId), plan = computeGroupPlan().filter(x => x.changed);
  if (!m || !plan.length) return closePop();
  const changedIds = new Set(plan.map(x => x.client.id));
  const changedNames = plan.map(x => alias(x.client.name));
  try {
    for (const item of plan) {
      if (!item.next.length) await api('grants/remove-all', {clientId:item.client.id, mailboxId:iId});
      else {
        for (const cap of item.rem) await api('grant', {clientId:item.client.id, mailboxId:iId, capability:cap, enabled:false});
        for (const cap of item.add) await api('grant', {clientId:item.client.id, mailboxId:iId, capability:cap, enabled:true});
      }
    }
  } catch (e) { pending = null; pop = null; $('pop').hidden = true; try { await refresh(); } catch { stale = true; renderNotices(); } throw new Error(e.message + ' Some changes may have been saved; the board shows what the server confirmed.'); }
  pending = null; pop = null; $('pop').hidden = true; await refresh();
  const freshInbox = inbox(iId), freshMembers = agentMembers(agentName);
  const confirmedItems = freshMembers.map(c => ({name:surfaceDesc(c), effective:freshInbox ? effectiveCaps(c.id, iId) : [], changed:changedIds.has(c.id)}));
  if (freshInbox && freshMembers.length) agentPanel(agentName, {mailbox:freshInbox.address, items:confirmedItems});
  const summary = 'Confirmed effective access on ' + m.address + ': ' + confirmedItems.filter(x => x.changed).map(x => x.name + ' → ' + capNames(x.effective)).join('; ');
  const hint = noteReload(changedNames);
  toast(hint ? summary + '. ' + hint : summary);
}

/* ---------- drawers and confirmations ---------- */
function openDrawer(kicker, title, body, foot) {
  const d = $('drawer'); closePop(false);
  if (!d.open) d.returnTo = document.activeElement;
  d.replaceChildren(...[h('div', {class:'d-head'}, h('div', {}, h('div', {class:'kicker', text:kicker}), h('h2', {id:'drawer-title', tabIndex:-1, text:title})), btn('×', async () => closeDrawer(), 'close', {'aria-label':'Close'})), h('div', {class:'d-body'}, body, h('p', {class:'error', id:'drawer-error', role:'alert'})), foot ? h('div', {class:'d-foot'}, foot) : null].filter(Boolean));
  if (!d.open) d.showModal(); $('drawer-title').focus();
}
function closeDrawer() { const d = $('drawer'); if (d.open) d.close(); }
function drawerClosed() { const d = $('drawer'); d.replaceChildren(); if (oauthPending) { oauthPending = false; api('connect/cancel', {}).catch(() => undefined); } if (connect) { connect.key = null; connect = null; } stopPoll(); if (d.returnTo?.isConnected) d.returnTo.focus(); }
function confirmBox(title, body, okLabel, danger, onOk) {
  const m = $('modal'); m.returnTo = document.activeElement;
  m.replaceChildren(h('div', {class:'d-head'}, h('h2', {id:'modal-title', tabIndex:-1, text:title})), h('div', {class:'d-body'}, body, h('p', {class:'error', id:'modal-error', role:'alert'})), h('div', {class:'d-foot'}, btn('Cancel', async () => m.close(), ''), btn(okLabel, async () => { await onOk(); m.close(); }, danger ? 'danger solid' : 'primary')));
  m.showModal(); $('modal-title').focus();
}
const box = (title, ...kids) => h('div', {class:'box'}, h('h3', {text:title}), ...kids);
const line = (...kids) => h('div', {class:'line'}, ...kids);
function inboxPanel(iId) {
  const m = inbox(iId); if (!m) return;
  const who = assistants().filter(a => capsOf(a.id, iId).length);
  const perms = box('Permissions this inbox allows', h('p', {class:'small muted', text:'Applies to every assistant on this inbox. Allowing one gives nobody access: you still choose per cable.'}));
  for (const cap of CAPS) {
    const g = consent(m).includes(cap), on = ceiling(m).includes(cap);
    const row = line(h('span', {}, h('b', {text:CAP[cap].L + ' · ' + CAP[cap].name}), h('br'), h('span', {class:'small muted', text:(cap === 'read' ? '' : CAP[cap].desc + ' ') + (!g ? (readOnlyProvider(m.provider) ? 'Not available on ' + providerLabel(m.provider) : 'Needs extra Google consent') : on ? 'Allowed' : 'Not allowed')})));
    if (g || on) row.append(btn(on ? 'Disallow' : 'Allow', async () => allowCap(m, cap, !on), ''));
    perms.append(row);
  }
  if (m.provider === 'imap') perms.append(h('p', {class:'small muted', text:'IMAP inboxes are read-only in this version. Use an IMAP-only app password with SMTP disabled.'}));
  else if (m.provider === 'microsoft') perms.append(h('p', {class:'small muted', text:'Outlook read is experimental and tested against synthetic Microsoft Graph.'}));
  else if (CAPS.some(c => c !== 'read' && !consent(m).includes(c))) perms.append(h('p', {class:'small', text:'Experimental Chat read, Calendar read and mail writes need extra Google consent first. No assistant gets new access from this.'}), btn('Ask Google for more access', async () => addInbox(m), ''));
  const filter = box('Sensitive-mail filter', h('p', {class:'small', text:m.filterEnabled ? 'On: login codes, password resets and similar mail are hidden from every assistant on this inbox. It’s a heuristic and can miss some.' : 'Off. Every assistant on this inbox can see login codes and password resets.'}), h('p', {class:'small muted', text:m.disabledRuleCount + ' disabled rules · ' + m.customRuleCount + ' custom rules · ' + m.allowedSenderCount + ' allowed senders. Detailed rules use the owner CLI.'}), btn(m.filterEnabled ? 'Turn filter off' : 'Turn filter on', async () => filterAction(m), m.filterEnabled ? 'danger' : 'primary'));
  const wired = box('Wired to', ...(who.length ? who.map(a => line(h('b', {text:alias(a.name)}), letters(a.id, iId))) : [h('p', {class:'muted', text:'Nothing yet.'})]));
  const disc = box('Disconnect', h('p', {class:'small muted', text:'Removes this inbox and every cable to it. ' + (m.provider === 'imap' ? 'Mail stays on your mail server; revoke the app password there to remove server access too.' : m.provider === 'microsoft' ? 'Mail stays in Outlook; remove Mailroom in your Microsoft account or organisation app settings to remove Microsoft’s permission too.' : 'Mail stays in Gmail; remove Mailroom in your Google Account connections to remove Google’s permission too.')}), btn('Disconnect inbox', async () => disconnectInbox(m), 'danger'));
  openDrawer('Inbox · ' + providerLabel(m.provider), m.address, [wired, perms, filter, disc]);
}
function allowCap(m, cap, on) {
  const hit = assistants().filter(a => has(a.id, m.id, cap));
  confirmBox((on ? 'Allow ' : 'Disallow ') + CAP[cap].name + ' on ' + m.address + '?', h('p', {text:on ? 'You’ll be able to add ' + CAP[cap].name + ' to cables on this inbox. No assistant gets it now.' : (hit.length ? words(hit.map(a => alias(a.name))) + ' will lose ' + CAP[cap].name + ' here.' : 'No cable uses it.')}), on ? 'Allow' : 'Disallow', !on && hit.length > 0, async () => {
    const affected = on ? [] : hit.map(a => alias(a.name));
    await api('mailbox/capabilities', {mailboxId:m.id, capabilities:on ? [...ceiling(m), cap] : ceiling(m).filter(c => c !== cap)});
    await refresh(); inboxPanel(m.id);
    if (affected.length) { const hint = noteReload(affected); if (hint) toast(hint); }
  });
}
function filterAction(m) {
  const who = assistants().filter(a => capsOf(a.id, m.id).length);
  confirmBox('Turn the filter ' + (m.filterEnabled ? 'off' : 'on') + '?', h('div', {class:m.filterEnabled ? 'warnbox' : ''}, m.filterEnabled ? 'Login codes and password resets on ' + m.address + ' become visible to ' + (who.length ? words(who.map(a => alias(a.name))) : 'anything you wire later') + '. Binary attachment contents are not scanned. This can’t recall mail already returned.' : 'Sensitive mail is hidden again from every assistant on this inbox.'), m.filterEnabled ? 'Turn filter off' : 'Turn filter on', m.filterEnabled, async () => { await api('mailbox/filter', {mailboxId:m.id, enabled:!m.filterEnabled}); await refresh(); inboxPanel(m.id); });
}
function disconnectInbox(m) {
  const who = assistants().filter(a => capsOf(a.id, m.id).length);
  confirmBox('Disconnect ' + m.address + '?', h('p', {text:(who.length ? words(who.map(a => alias(a.name))) + ' get unplugged from it. ' : 'Nothing is wired to it. ') + 'Reconnecting starts read-only. ' + pastDisclosure}), 'Disconnect inbox', true, async () => { await api('mailbox/disconnect', {mailboxId:m.id}); closeDrawer(); await refresh(); toast('Disconnected ' + m.address); });
}
function integrationBox(members) {
  const ms = inboxes(), hasGmailClient = oauthClientsFor('gmail').length > 0;
  const rows = [];
  const mailReady = ms.filter(m => usable(m, 'read'));
  const mailStatus = !ms.length ? 'Unconnected · connect an inbox first' : 'Connected (' + mailReady.length + ' of ' + ms.length + ' ' + (ms.length === 1 ? 'account' : 'accounts') + ')';
  const mailSurfaces = members.filter(c => ms.some(m => effectiveCaps(c.id, m.id).includes('read')));
  const mailRight = mailSurfaces.length ? (members.length > 1 ? mailSurfaces.length + '/' + members.length + ' surfaces' : 'Granted') : (mailReady.length ? 'Not granted' : 'Unconnected');
  rows.push(line(h('span', {}, h('b', {text:'Mail'}), h('br'), h('span', {class:'small muted', text:mailStatus})), h('span', {class:'small muted', text:mailRight})));
  for (const [label, cap] of [['Google Calendar (experimental)', 'calendar_read'], ['Google Chat (experimental)', 'chat_read']]) {
    const usableOn = ms.filter(m => usable(m, cap));
    const consented = ms.filter(m => consent(m).includes(cap));
    const gmails = ms.filter(m => m.provider === 'gmail');
    let detail;
    if (usableOn.length) detail = 'Available on ' + usableOn.map(m => m.address).join(', ');
    else if (consented.length) detail = 'Unavailable · allow in inbox settings for ' + consented.map(m => m.address).join(', ');
    else if (gmails.length) detail = 'Unavailable · needs Google consent on ' + gmails.map(m => m.address).join(', ');
    else if (ms.length) detail = 'Unavailable · not supported on ' + words([...new Set(ms.map(m => providerLabel(m.provider)))]);
    else detail = hasGmailClient ? 'Unconnected · connect a Gmail inbox first' : 'Unavailable · no Google OAuth client configured';
    const grantedSurfaces = members.filter(c => ms.some(m => effectiveCaps(c.id, m.id).includes(cap)));
    const right = grantedSurfaces.length ? (members.length > 1 ? grantedSurfaces.length + '/' + members.length + ' surfaces' : 'Granted') : (usableOn.length ? 'Not granted' : (!ms.length && hasGmailClient ? 'Unconnected' : 'Unavailable'));
    rows.push(line(h('span', {}, h('b', {text:label}), h('br'), h('span', {class:'small muted', text:detail})), h('span', {class:'small muted', text:right})));
  }
  return box('Integrations', ...rows);
}
function confirmedBox(confirmed) {
  if (!confirmed) return null;
  return h('div', {class:'okbox', role:'status', data:{confirmed:'1'}},
    h('b', {text:'Confirmed effective permissions on ' + confirmed.mailbox}),
    ...confirmed.items.map(item => line(h('span', {text:item.name + (item.changed ? '' : ' (unchanged)')}), h('b', {text:capNames(item.effective)}))));
}
function agentPanel(agentName, confirmed) {
  const members = agentMembers(agentName); if (!members.length) return closeDrawer();
  const last = assistants().length <= 1;
  const surfaces = box('Enrolled surfaces',
    h('p', {class:'small muted', text:'Grouped by explicit agent identity. Connection status, audit history and revocation stay separate per surface.'}),
    ...members.map(c => {
      const access = inboxes().map(m => ({m, eff:effectiveCaps(c.id, m.id)})).filter(x => x.eff.length);
      const summary = access.length ? access.map(x => x.m.address + ': ' + capNames(x.eff)).join(' · ') : 'No effective access';
      return box(alias(c.name),
        line(h('span', {text:'Runtime'}), h('span', {text:c.runtime || 'Not set'})),
        line(h('span', {text:'Device'}), h('span', {text:c.device || 'Not set'})),
        line(h('span', {text:'Status'}), c.lastUsedAt ? h('span', {class:'status ok'}, h('span', {class:'dot'}), 'Connected · last request ' + when(c.lastUsedAt)) : h('span', {class:'status wait'}, h('span', {class:'dot'}), 'Waiting for first request')),
        line(h('span', {text:'Effective access'}), h('span', {text:summary})),
        h('div', {class:'actions'},
          btn('Surface access', async () => asstPanel(c.id), ''),
          btn('Surface audit', async () => history(c.id), ''),
          btn('Disconnect ' + alias(c.name), async () => revoke(c), 'danger', {disabled:last, title:last ? 'Connect a replacement before disconnecting the last assistant.' : undefined})));
    }),
    btn('+ Add ' + agentName + ' surface', async () => connectFlow(agentName), ''));
  const accounts = box('Shared access by account', h('p', {class:'small muted', text:'Shared controls preview every enrolled surface they would change and keep narrower per-surface restrictions unless you change them.'}));
  if (!state.mailboxes.length) accounts.append(h('p', {class:'muted', text:'No account is connected. Connect an inbox first.'}), btn('Connect inbox', async () => addInbox(), ''));
  for (const m of inboxes()) {
    const provider = consent(m), allowed = ceiling(m);
    const missingConsent = CAPS.filter(cap => !provider.includes(cap));
    const missingAllowance = provider.filter(cap => !allowed.includes(cap));
    const account = box(m.address,
      line(h('span', {text:m.provider === 'imap' ? 'Verified provider access' : 'Verified provider consent'}), h('span', {text:capNames(provider)})),
      line(h('span', {text:'Mailroom allowance'}), h('span', {text:capNames(allowed)})),
      ...members.map(c => line(h('span', {text:surfaceDesc(c)}), h('b', {text:capNames(effectiveCaps(c.id, m.id))}))));
    if (members.every(c => !capsOf(c.id, m.id).length)) account.append(h('p', {class:'small muted', text:'No grant yet. Edit shared access or pick a surface above.'}));
    if (missingConsent.length && m.provider === 'gmail') account.append(h('p', {class:'small muted', text:'For ' + capNames(missingConsent) + ', ask Google for consent in inbox settings first.'}));
    if (missingAllowance.length) account.append(h('p', {class:'small muted', text:'For ' + capNames(missingAllowance) + ', allow it in inbox settings before granting it.'}));
    account.append(h('div', {class:'actions'}, btn('Edit shared access', async () => { closeDrawer(); openGroupPop(agentName, m.id, null, 'agent'); }, ''), btn('Inbox settings', async () => inboxPanel(m.id), 'link')));
    accounts.append(account);
  }
  openDrawer('Agent · ' + members.length + (members.length === 1 ? ' surface' : ' surfaces'), agentName, [confirmedBox(confirmed), integrationBox(members), surfaces, accounts].filter(Boolean));
}
function clientPolicyBox(a) {
  const config = a.config;
  const limit = h('input', {type:'number', min:1, step:1, required:true, value:config.sendsPerHour});
  const domains = h('input', {type:'text', value:config.recipientDomains.join(', '), spellcheck:false, autocomplete:'off'});
  const binary = h('select', {},
    h('option', {value:'deny', selected:config.binaryAttachments === 'deny', text:'Withhold bytes'}),
    h('option', {value:'allow', selected:config.binaryAttachments === 'allow', text:'Allow bytes'}));
  return box('Mail policy',
    h('label', {class:'field'}, 'Sends per hour across all inboxes', limit),
    h('label', {class:'field'}, 'Allowed recipient domains', domains),
    h('p', {class:'small muted', text:'Use comma-separated exact domains. Leave blank to allow all domains.'}),
    h('label', {class:'field'}, 'Unscanned binary attachments', binary),
    btn('Save mail policy', async () => {
      if (!limit.reportValidity()) return;
      await api('client/config', {clientId:a.id, config:{
        sendsPerHour:limit.valueAsNumber,
        recipientDomains:domains.value.split(',').map(domain => domain.trim()).filter(Boolean),
        binaryAttachments:binary.value,
      }});
      await refresh();
      asstPanel(a.id);
      toast('Mail policy saved');
    }, 'primary'));
}
function asstPanel(aId, confirmed) {
  const a = asst(aId); if (!a) return;
  const ins = inboxes().filter(m => capsOf(aId, m.id).length), last = assistants().length <= 1, group = agentOf(a);
  const conn = box('Connection', ...[['Agent', a.agent], ['Runtime', a.runtime], ['Device', a.device]].map(([k, v]) => line(h('span', {text:k}), h('span', {text:v || 'Not set'}))), line(h('span', {text:'Status'}), a.lastUsedAt ? h('span', {class:'status ok'}, h('span', {class:'dot'}), 'Connected · last request ' + when(a.lastUsedAt)) : h('span', {class:'status wait'}, h('span', {class:'dot'}), 'Waiting for first request')), h('p', {class:'small muted', text:'Mail it reads goes to whichever AI provider runs this assistant.'}), h('div', {class:'actions'}, btn('Show setup steps', async () => setupSteps(a), ''), btn('Surface audit', async () => history(a.id), ''), group ? btn('Back to ' + group + ' group', async () => agentPanel(group), 'link') : null));
  const accounts = box('Access by account', h('p', {class:'small muted', text:'Provider consent, Mailroom allowance and this connection’s grants are separate. Effective access requires all three.'}));
  if (!state.mailboxes.length) accounts.append(h('p', {class:'muted', text:'No account is connected. Connect an inbox first.'}), btn('Connect inbox', async () => addInbox(), ''));
  for (const m of inboxes()) {
    const provider = consent(m), allowed = ceiling(m), granted = capsOf(aId, m.id);
    const effective = granted.filter(cap => provider.includes(cap) && allowed.includes(cap));
    const missingConsent = CAPS.filter(cap => !provider.includes(cap));
    const missingAllowance = provider.filter(cap => !allowed.includes(cap));
    const account = box(m.address,
      line(h('span', {text:m.provider === 'imap' ? 'Verified provider access' : 'Verified provider consent'}), h('span', {text:capNames(provider)})),
      line(h('span', {text:'Mailroom allowance'}), h('span', {text:capNames(allowed)})),
      line(h('span', {text:'Granted to this connection'}), h('span', {text:capNames(granted)})),
      line(h('span', {text:'Effective now'}), h('b', {text:capNames(effective)})));
    if (!granted.length) account.append(h('p', {class:'small muted', text:'No grant yet. Edit access to choose what this connection can use.'}));
    if (missingConsent.length && m.provider === 'gmail') account.append(h('p', {class:'small muted', text:'For ' + capNames(missingConsent) + ', ask Google for consent in inbox settings first.'}));
    if (missingAllowance.length) account.append(h('p', {class:'small muted', text:'For ' + capNames(missingAllowance) + ', allow it in inbox settings before granting it.'}));
    account.append(h('div', {class:'actions'}, btn('Edit access', async () => { closeDrawer(); openPop(aId, m.id, null, 'asst'); }, ''), btn('Inbox settings', async () => inboxPanel(m.id), 'link')));
    accounts.append(account);
  }
  const wired = box('Wired to', ...(ins.length ? ins.map(m => line(h('b', {text:m.address}), letters(aId, m.id))) : [h('p', {class:'muted', text:'Nothing yet. Drag a cable from its plug to an inbox.'})]));
  const disc = box('Disconnect', h('p', {class:'small muted', text:'Its key stops working and every cable is unplugged. The app itself isn’t touched. Lost the key? Connect it again, then disconnect this one.'}), btn('Disconnect ' + alias(a.name), async () => revoke(a), 'danger', {disabled:last, title:last ? 'Connect a replacement before disconnecting the last assistant.' : undefined}), last ? h('p', {class:'small muted', text:'This is the last connected assistant. Connect a replacement first.'}) : null);
  openDrawer('Assistant', alias(a.name), [confirmedBox(confirmed), conn, integrationBox([a]), a.config && clientPolicyBox(a), accounts, wired, disc].filter(Boolean));
}
function revoke(a) {
  const ins = inboxes().filter(m => capsOf(a.id, m.id).length);
  confirmBox('Disconnect ' + alias(a.name) + '?', h('div', {}, h('p', {text:'Its key stops working immediately and these cables are unplugged:'}), ...(ins.length ? ins.map(m => line(h('span', {text:m.address}), letters(a.id, m.id))) : [h('p', {class:'muted', text:'(none)'})]), h('p', {class:'small muted', text:'Only this connection is affected; sibling surfaces and other assistants stay untouched. ' + pastDisclosure})), 'Disconnect', true, async () => { await api('client/revoke', {clientId:a.id}); closeDrawer(); await refresh(); toast(alias(a.name) + ' disconnected'); });
}
function history(filterClientId) {
  const client = filterClientId ? state.clients.find(c => c.id === filterClientId) : null;
  const all = state.activity.slice(0, 30);
  const items = client ? all.filter(x => x.clientId ? x.clientId === client.id : x.client === client.name) : all;
  const header = client ? h('p', {class:'small muted', text:'Showing recent activity for ' + surfaceDesc(client) + ' only.'}) : null;
  const list = items.length ? h('ol', {class:'hist'}, items.map(x => {
    const who = x.clientId ? state.clients.find(c => c.id === x.clientId) : null;
    const label = who ? surfaceDesc(who) : alias(x.client);
    return h('li', {}, h('span', {}, h('b', {text:Object.hasOwn(actionNames, x.action) ? actionNames[x.action] : 'Tool request'}), h('br'), h('span', {class:'small muted', text:label + ' · ' + x.mailbox + ' · ' + (x.outcome === 'ok' ? 'Completed' : x.outcome === 'uncertain' ? 'Completion uncertain · check it yourself' : x.outcome === 'intent' ? 'Started · completion not yet known' : 'Refused or failed')})), h('span', {class:'small muted nowrap', text:when(x.time)}));
  })) : h('p', {class:'muted', text:client ? 'No requests recorded for this connection yet.' : 'No requests recorded yet.'});
  const foot = [btn('Refresh', async () => { await refresh(); history(filterClientId); }, '')];
  if (client) {
    foot.push(btn('All activity', async () => history(), 'link'));
    if (agentOf(client)) foot.push(btn('Back to ' + agentOf(client), async () => agentPanel(agentOf(client)), 'link'));
  }
  openDrawer(client ? 'Connection audit' : 'History', client ? alias(client.name) : 'Recent activity', [header, list].filter(Boolean), foot);
}

/* ---------- connect an assistant ---------- */
function stopPoll() { if (poll && W.clearInterval) W.clearInterval(poll); poll = null; }
function connectFlow(presetAgent) { connect = {step:1, app:null, name:'', agent:presetAgent || '', device:'', key:null, id:null}; drawConnect(); }
const mcpUrl = () => (location.origin || 'https://YOUR-MAILROOM') + '/mcp';
function stepsFor(app) {
  const appName = APPS[app].name;
  const test = {t:'Restart or reconnect ' + appName + ', then ask it: “What Mailroom inboxes can you see?”', d:'It should answer “none”. That means it’s connected and nothing is wired yet. This page turns green when it checks in.'};
  const envKey = {t:'Supply the key as MAILROOM_ASSISTANT_TOKEN in the environment that launches ' + appName + '.', d:'Use your password manager or secret store.', key:true};
  if (app === 'claudecode') {
    const config = JSON.stringify({type:'http', url:mcpUrl(), headers:{Authorization:'Bearer $' + '{MAILROOM_ASSISTANT_TOKEN}'}});
    return [{t:'Run this command on the computer where Claude Code runs.', code:"claude mcp add-json --scope user mailroom '" + config.replaceAll("'", "'\\''") + "'"}, envKey, test];
  }
  if (app === 'vscode') {
    const config = {
      inputs: [{type:'promptString', id:'mailroom-key', description:'Mailroom assistant key', password:true}],
      servers: {mailroom:{type:'http', url:mcpUrl(), headers:{Authorization:'Bearer $' + '{input:mailroom-key}'}}}
    };
    return [{t:'In VS Code, run “MCP: Open User Configuration” from the Command Palette.'}, {t:'Merge this configuration into your user mcp.json.', d:'Keep other inputs and servers in the file.', code:JSON.stringify(config, null, 2)}, {t:'Start Mailroom from “MCP: List Servers”. Paste your key when VS Code prompts you.', key:true}, test];
  }
  if (app === 'cursor') {
    const config = {mcpServers:{mailroom:{url:mcpUrl(), headers:{Authorization:'Bearer $' + '{env:MAILROOM_ASSISTANT_TOKEN}'}}}};
    return [{t:'Open your user mcp.json in Cursor.', d:'Keep other servers in the file.'}, {t:'Merge this configuration into mcp.json.', code:JSON.stringify(config, null, 2)}, envKey, test];
  }
  if (app === 't3code') return [{t:'In T3 Code, open the settings for the agent it runs and find its MCP servers.', d:'T3 Code hands MCP servers to that agent, so Mailroom is added there. Use a separate connection for each agent and computer.'}, {t:'Add a remote MCP server named mailroom. Choose “Streamable HTTP”.', code:mcpUrl()}, {t:'Add a header named Authorization with this value:', code:'Bearer PASTE_KEY_HERE'}, {t:'Replace PASTE_KEY_HERE with your key.', key:true}, test];
  return [{t:'In your app, add a remote MCP server.', d:'Choose “Streamable HTTP” if it asks for a transport.'}, {t:'Server address', code:mcpUrl()}, {t:'Add a header named Authorization with this value:', code:'Bearer PASTE_KEY_HERE'}, {t:'Replace PASTE_KEY_HERE with your key.', key:true}, test];
}
function copyBtn(textFn, label, cls) { const b = h('button', {type:'button', class:'copy' + (cls ? ' ' + cls : ''), text:label || 'Copy'}); b.onclick = async () => { try { await navigator.clipboard.writeText(textFn()); b.textContent = 'Copied ✓'; say('Copied'); W.setTimeout?.(() => { b.textContent = label || 'Copy'; }, 1600); } catch { toast('Couldn’t copy. Select the text and copy it yourself.'); } }; return b; }
function guide(app, withKey) {
  const steps = stepsFor(app);
  const plain = () => steps.map((s, k) => (k + 1) + '. ' + s.t + (s.d ? '\n   ' + s.d : '') + (s.code ? '\n\n' + s.code + '\n' : '') + (s.key ? '\n   (Get the key from the Mailroom dashboard. It isn’t included here.)' : '')).join('\n');
  const list = h('ol', {class:'steps'}, steps.map((s, k) => h('li', {}, h('span', {class:'gn', text:String(k + 1)}), h('div', {class:'gb'}, h('div', {class:'gt', text:s.t}), s.d ? h('div', {class:'small muted', text:s.d}) : null, s.code ? h('div', {class:'cp'}, h('pre', {class:'code', text:s.code}), copyBtn(() => s.code)) : null, s.key ? (withKey && connect && connect.key ? [h('div', {class:'cp'}, h('pre', {class:'code keyv', id:'one-time-key', text:connect.key}), copyBtn(() => (connect && connect.key) || '', 'Copy key', 'primary')), h('div', {class:'small muted', text:'Shown only while this panel is open. Don’t paste it into a chat.'})] : h('div', {class:'small muted', text:'Use the key you saved when you connected it.'})) : null))));
  return h('div', {class:'guide-wrap'}, list, h('p', {class:'small muted'}, 'Setting it up on another computer? ', copyBtn(plain, 'Copy these steps without the key', 'link')));
}
function drawConnect() {
  if (!connect) return;
  const bar = h('div', {class:'steps-bar'}, ['App', 'Name', 'Set up', 'Wire'].map((s, k) => h('span', {class:k + 1 <= connect.step ? 'on' : '', text:(k + 1) + '. ' + s})));
  let body, foot;
  if (connect.step === 1) {
    const list = h('div', {class:'clients', role:'radiogroup', 'aria-label':'App'});
    for (const [k, c] of Object.entries(APPS)) { const input = h('input', {type:'radio', name:'app', value:k, checked:connect.app === k, disabled:!c.ok, id:'app-' + k}); input.onchange = () => { connect.app = k; }; list.append(h('label', {class:'client' + (c.ok ? '' : ' off'), htmlFor:'app-' + k}, input, h('span', {class:'n', text:c.name + (c.ok ? '' : ' · not yet')}), h('span', {class:'d', text:c.d}))); }
    const entries = boardEntries();
    const change = h('div', {class:'clients', 'data-existing-agents':'1'}, entries.length ? entries.map(e => e.kind === 'agent' ? btn(e.label + ' · ' + e.members.length + (e.members.length === 1 ? ' surface' : ' surfaces'), async () => { closeDrawer(); agentPanel(e.agent); }, 'client') : btn(e.label + (e.client.lastUsedAt ? '' : ' · not checked in yet'), async () => { closeDrawer(); asstPanel(e.client.id); }, 'client')) : h('p', {class:'small muted', text:'No assistants are connected yet. Connect a new one below.'}));
    body = [h('p', {text:'Mailroom doesn’t create an assistant. It gives an app you already use a private key, so it can reach your mail only where you wire it.'}), h('p', {class:'label', text:'Change an existing assistant'}), h('p', {class:'small muted', text:'Already connected? Pick it to see its connection and change what it can reach. No new key is made.'}), change, h('p', {class:'label', text:'Or connect a new app or harness'}), h('p', {class:'small muted', text:'Each computer gets its own key. Use Other MCP client if your app isn’t listed.'}), list];
    foot = [btn('Cancel', async () => closeDrawer(), ''), btn('Next', async () => { if (!connect.app) throw new Error('Pick the app you’re connecting.'); connect.step = 2; drawConnect(); }, 'primary')];
  } else if (connect.step === 2) {
    const input = h('input', {id:'connect-name', value:connect.name || APPS[connect.app].name + ' laptop', maxLength:80, autocomplete:'off'});
    const agentInput = h('input', {id:'connect-agent', value:connect.agent || '', maxLength:60, autocomplete:'off', placeholder:'Optional, e.g. Research'});
    const device = h('input', {id:'connect-device', value:connect.device || '', maxLength:60, autocomplete:'off', placeholder:'Optional, e.g. MacBook'});
    body = [h('p', {text:'Connecting ' + APPS[connect.app].name + '.'}), h('div', {class:'field'}, h('label', {htmlFor:'connect-name', text:'Name this connection'}), input, h('span', {class:'small muted', text:'One key per computer, so you can cut off one without the others. It starts with no cables.'})), h('div', {class:'field'}, h('label', {htmlFor:'connect-agent', text:'Agent (optional)'}), agentInput, h('span', {class:'small muted', text:'Use the same agent name on surfaces that belong to one personal assistant. Leave blank for an independent connection.'})), h('div', {class:'field'}, h('label', {htmlFor:'connect-device', text:'Device'}), device, h('span', {class:'small muted', text:'Shown beside the connection so you can tell computers apart.'}))];
    foot = [btn('Back', async () => { connect.step = 1; drawConnect(); }, ''), btn('Create key', async () => { const name = input.value.trim(); const agentVal = agentInput.value.trim(); const payload = {name, runtime:APPS[connect.app].name, device:device.value.trim() || null}; if (agentVal) payload.agent = agentVal; const result = await api('client/create', payload); if (!connect || !$('drawer').open) return; connect.name = name; connect.agent = agentVal; connect.device = device.value.trim(); connect.key = result.token; connect.id = result.id; connect.step = 3; drawConnect(); startPoll(); try { await refresh(); } catch { stale = true; renderNotices(); } }, 'primary')];
  } else {
    const a = state.clients.find(c => c.id === connect.id), ok = Boolean(a && a.lastUsedAt);
    if (ok) stopPoll();
    body = [h('p', {}, h('b', {text:ok ? 'Done.' : (stepsFor(connect.app).length + ' steps.')}), ok ? '' : ' Follow these on the computer where ' + APPS[connect.app].name + ' runs.'), ok ? null : guide(connect.app, true),
      h('div', {class:'live' + (ok ? ' ok' : ''), role:'status'}, ok ? [h('span', {class:'tick', text:'✓'}), h('div', {}, h('b', {text:connect.name + ' is connected.'}), h('div', {class:'small', text:'It can’t see any mail yet. Wire it to an inbox to choose what it can do.'}))] : [h('span', {class:'spinner'}), h('div', {}, h('b', {text:'Waiting for ' + connect.name + ' to check in…'}), h('div', {class:'small muted', text:'This updates by itself after the last step.'}))])];
    foot = ok ? [btn('Later', async () => closeDrawer(), ''), btn('Wire it to an inbox →', async () => { const id = connect.id, ag = connect.agent; closeDrawer(); view = 'wire'; armed = ag ? 'agent:' + ag : id; render(); toast('Now click an inbox to wire ' + (ag || alias(asst(id)?.name || ''))); }, 'primary')] : [btn('Finish later', async () => closeDrawer(), '')];
  }
  openDrawer('Connect an assistant', connect.step === 1 ? 'Connect an assistant you already use' : (connect.name || APPS[connect.app].name), [bar, ...body], foot);
}
function startPoll() { stopPoll(); if (W.setInterval) poll = W.setInterval(() => { if (!busy && connect && connect.step === 3) run(refresh); }, 4000); }
function setupSteps(a) { const list = h('div', {class:'clients'}); for (const [k, c] of Object.entries(APPS)) if (c.ok) list.append(btn(c.name, async () => openDrawer('Setup steps · ' + c.name, alias(a.name), guide(k, false)), 'client')); openDrawer('Setup steps', alias(a.name), [h('p', {text:'Which app is this?'}), list]); }

/* ---------- connect an inbox ---------- */
function addInbox(target) {
  if (target) return gmailForm(target);
  openDrawer('Connect an inbox', 'Connect an inbox', [h('p', {text:'New inboxes start read-only and wired to nothing.'}), h('div', {class:'clients'}, btn('Gmail · sign in with Google', async () => gmailForm(), 'client'), btn('Outlook · Experimental read-only access', async () => outlookForm(), 'client'), btn('IMAP · app password over TLS (read-only)', async () => imapForm(), 'client'))]);
}
const oauthClientsFor = (provider) => state.oauthClients.filter(c => c.provider === provider).map(c => c.name);
function gmailForm(target) {
  const clients = oauthClientsFor('gmail');
  if (!clients.length) return openDrawer('Connect Gmail', 'Gmail isn’t set up', h('p', {text:'No Google OAuth client is configured. Add one in the server settings first.'}));
  const email = h('input', {id:'gmail-address', type:'email', value:target ? target.address : '', autocomplete:'off', disabled:Boolean(target)});
  const select = h('select', {id:'oauth-client'}, clients.map(n => h('option', {value:n, text:n})));
  const checks = [];
  const consentCaps = target ? CAPS.filter(cap => cap === 'chat_read' || cap === 'calendar_read' || cap !== 'read' && ['draft','organize','send'].includes(cap)) : [];
  const caps = target ? h('div', {class:'box'}, h('h3', {text:'Ask Google for'}), consentCaps.map(cap => { const input = h('input', {type:'checkbox', id:'consent-' + cap, checked:ceiling(target).includes(cap)}); checks.push({cap, input}); return h('label', {class:'tog', htmlFor:'consent-' + cap}, input, h('span', {class:'n', text:CAP[cap].name}), h('span', {class:'d', text:CAP[cap].desc})); }), h('p', {class:'small muted', text:'Google’s permissions can be broader than single actions. Mailroom keeps each permission separate per cable. Permissions you untick are removed from this inbox and its cables.'})) : null;
  openDrawer(target ? 'Inbox · Extra Google access' : 'Connect an inbox', target ? target.address : 'Connect a Gmail inbox', [
    h('ol', {class:'plain'}, h('li', {text:'Open Google sign-in and approve ' + (target ? 'the permissions below' : 'read-only access') + '.'}), h('li', {}, 'Google ends on a localhost page that won’t load. ', h('b', {text:'That’s expected.'})), h('li', {text:'Copy that page’s full address and paste it here within 10 minutes.'})),
    h('div', {class:'field'}, h('label', {htmlFor:'gmail-address', text:'Gmail address (optional)'}), email), caps,
    h('div', {class:'field'}, h('label', {htmlFor:'oauth-client', text:'Google OAuth client'}), select),
    h('p', {class:'small muted', text:'Check the account you pick at Google. A plain reconnect keeps privacy settings and read cables, but removes upgraded permissions (Chat read, Calendar read and writes).'})
  ], [btn('Cancel', async () => closeDrawer(), ''), btn('Prepare Google sign-in', async () => {
    const selected = checks.filter(c => c.input.checked).map(c => c.cap);
    const capabilities = target ? [...new Set(['read', ...selected])] : ['read'];
    const result = await api('connect/start', {oauthClient:select.value, loginHint:email.value, mailboxId:target?.id, capabilities});
    if (!$('drawer').open) { api('connect/cancel', {}).catch(() => undefined); return; }
    oauthPending = true;
    const cb = h('textarea', {id:'gmail-callback', autocomplete:'off', spellcheck:false});
    openDrawer('Connect Gmail', 'Finish connecting', [h('a', {class:'button primary', href:result.url, target:'_blank', rel:'noopener noreferrer', text:'Open Google sign-in ↗'}), h('div', {class:'field'}, h('label', {htmlFor:'gmail-callback', text:'Full localhost address from your browser'}), cb), h('p', {class:'small muted', text:'Treat this address as private. Don’t paste it into chat or share it.'})], [btn('Cancel', async () => closeDrawer(), ''), btn('Connect inbox', async () => { const value = cb.value; cb.value = ''; const done = await api('connect/finish', {callback:value}); oauthPending = false; closeDrawer(); await refresh(); toast('Connected ' + done.address + '. No assistant got new access.'); }, 'primary')]);
  }, 'primary')]);
}
function outlookForm() {
  const clients = oauthClientsFor('microsoft');
  if (!clients.length) return openDrawer('Connect Outlook', 'Outlook isn’t set up', h('p', {text:'No Microsoft app registration is configured. Add one in the server settings first.'}));
  const email = h('input', {id:'outlook-address', type:'email', autocomplete:'off'});
  const select = h('select', {id:'oauth-client'}, clients.map(n => h('option', {value:n, text:n})));
  openDrawer('Connect an inbox', 'Connect an Outlook inbox', [
    h('ol', {class:'plain'}, h('li', {text:'Open Microsoft sign-in and approve read-only access.'}), h('li', {}, 'Microsoft ends on a localhost page that won’t load. ', h('b', {text:'That’s expected.'})), h('li', {text:'Copy that page’s full address and paste it here within 10 minutes.'})),
    h('div', {class:'field'}, h('label', {htmlFor:'outlook-address', text:'Outlook or Microsoft 365 address (optional)'}), email),
    h('div', {class:'field'}, h('label', {htmlFor:'oauth-client', text:'Microsoft app registration'}), select),
    h('p', {class:'small muted', text:'Outlook read is experimental and tested against synthetic Microsoft Graph. Check the account you pick at Microsoft. Some work accounts need an administrator to approve Mailroom first.'})
  ], [btn('Cancel', async () => closeDrawer(), ''), btn('Prepare Microsoft sign-in', async () => {
    const result = await api('connect/start', {oauthClient:select.value, loginHint:email.value, capabilities:['read']});
    if (!$('drawer').open) { api('connect/cancel', {}).catch(() => undefined); return; }
    oauthPending = true;
    const cb = h('textarea', {id:'outlook-callback', autocomplete:'off', spellcheck:false});
    openDrawer('Connect Outlook', 'Finish connecting', [h('a', {class:'button primary', href:result.url, target:'_blank', rel:'noopener noreferrer', text:'Open Microsoft sign-in ↗'}), h('div', {class:'field'}, h('label', {htmlFor:'outlook-callback', text:'Full localhost address from your browser'}), cb), h('p', {class:'small muted', text:'Treat this address as private. Don’t paste it into chat or share it.'})], [btn('Cancel', async () => closeDrawer(), ''), btn('Connect inbox', async () => { const value = cb.value; cb.value = ''; const done = await api('connect/finish', {callback:value}); oauthPending = false; closeDrawer(); await refresh(); toast('Connected ' + done.address + ' (Outlook, read-only). No assistant got access.'); }, 'primary')]);
  }, 'primary')]);
}
function imapForm() {
  const f = (id, label, type, value, ph) => { const input = h('input', {id, type:type || 'text', value:value || '', placeholder:ph, autocomplete:'off'}); return [h('div', {class:'field'}, h('label', {htmlFor:id, text:label}), input), input]; };
  const [hostF, host] = f('imap-host', 'IMAP host', 'text', '', 'mail.example.com'), [portF, port] = f('imap-port', 'Port', 'text', '993');
  const sec = h('select', {id:'imap-security'}, h('option', {value:'tls', text:'Implicit TLS (recommended, port 993)'}), h('option', {value:'starttls', text:'STARTTLS (port 143)'}));
  sec.onchange = () => { if (port.value === '993' && sec.value === 'starttls') port.value = '143'; else if (port.value === '143' && sec.value === 'tls') port.value = '993'; };
  const [userF, user] = f('imap-user', 'Username / email', 'email'), [addrF, addr] = f('imap-address', 'Mailbox email (if different)', 'email'), [pwF, pw] = f('imap-password', 'App password', 'password');
  openDrawer('Connect an inbox', 'Connect an IMAP inbox', [h('div', {class:'warnbox', text:'Use a dedicated app password with IMAP only (SMTP off). Mailroom opens folders read-only and encrypts the password at rest.'}), hostF, portF, h('div', {class:'field'}, h('label', {htmlFor:'imap-security', text:'Connection security'}), sec), userF, addrF, pwF], [btn('Cancel', async () => closeDrawer(), ''), btn('Verify and connect', async () => {
    const password = pw.value; pw.value = '';
    const payload = {host:host.value, secure:sec.value === 'tls', username:user.value, password};
    if (port.value.trim()) payload.port = Number(port.value.trim()); if (addr.value.trim()) payload.address = addr.value.trim();
    const done = await api('connect/imap', payload); closeDrawer(); await refresh(); toast('Connected ' + done.address + ' (IMAP, read-only). No assistant got access.');
  }, 'primary')]);
}

/* ---------- boot ---------- */
$('login-form')?.addEventListener('submit', (e) => { e.preventDefault(); run(async () => { const token = $('owner-token').value; $('owner-token').value = ''; await api('login', {token}); location.reload(); }); });
try { const saved = W.localStorage?.getItem('mailroom-theme'); if (saved && document.documentElement) document.documentElement.dataset.theme = saved; } catch { /* optional */ }
if ($('dashboard')) {
  $('view-wire').onclick = () => { view = 'wire'; armed = null; render(); };
  $('view-grid').onclick = () => { view = 'grid'; armed = null; render(); };
  $('history').onclick = () => run(async () => history());
  $('logout').onclick = () => run(async () => { await api('logout', {}); location.reload(); });
  $('theme').onclick = () => { const root = document.documentElement; const next = root.dataset.theme === 'light' ? 'dark' : 'light'; root.dataset.theme = next; try { W.localStorage?.setItem('mailroom-theme', next); } catch { /* optional */ } };
  $('drawer').addEventListener('close', drawerClosed);
  $('modal').addEventListener('close', () => { $('modal').replaceChildren(); if ($('modal').returnTo?.isConnected) $('modal').returnTo.focus(); });
  document.addEventListener?.('pointermove', moveDrag);
  document.addEventListener?.('pointerup', endDrag);
  document.addEventListener?.('pointercancel', () => { if (!drag) return; drag = null; lastPointer = Date.now(); layoutWires(); });
  document.addEventListener?.('keydown', (e) => { if (e.key !== 'Escape') return; if (pop && !$('modal').open) { e.preventDefault?.(); closePop(); } else if (armed && !$('drawer').open) { armed = null; render(); } });
  document.addEventListener?.('pointerdown', (e) => { if (!pop) return; for (let n = e.target; n; n = n.parentElement) if (n.id === 'pop' || (n.dataset && n.dataset.slot)) return; closePop(false); });
  W.addEventListener?.('resize', () => { if (!state) return; if (view === 'wire') layoutWires(); else fitGrid(); if (pop) drawPop(); });
  run(refresh);
}
`;

export function page(authenticated: boolean, nonce: string): string {
  const shell = authenticated ? `
  <header class="top"><div class="brand"><span class="mark" aria-hidden="true"></span>Mailroom</div><nav aria-label="Account"><button id="history" class="link" type="button">History</button><a class="link" href="/owner/help">Help</a><button id="theme" class="link theme" type="button" aria-label="Switch between light and dark" title="Light / dark">◐</button><button id="logout" class="link" type="button">Sign out</button></nav></header>
  <p id="message" class="message" role="status" aria-live="polite" hidden></p>
  <main id="dashboard" aria-busy="true">
  <section class="lede" aria-labelledby="page-title"><h1 id="page-title">Who can use which inbox</h1><div class="seg" role="group" aria-label="View"><button id="view-wire" type="button" aria-pressed="true">Wiring</button><button id="view-grid" type="button" aria-pressed="false">Grid</button></div><div id="notices" class="notices" role="status" aria-live="polite"></div><div class="legend" aria-hidden="true"><span class="k"><span class="swatch"></span>Access</span><span class="k"><span class="swatch s"></span>Can send</span><span class="k"><span class="swatch f"></span>Filter off</span><span class="sep"></span><span class="k"><span class="L on">R</span>Read</span><span class="k"><span class="L on">C</span>Chat</span><span class="k"><span class="L on">K</span>Calendar</span><span class="k"><span class="L on">D</span>Draft</span><span class="k"><span class="L on">O</span>Organise</span><span class="k"><span class="L on s">S</span>Send</span></div></section>
  <div id="setup" class="setup" hidden></div>
  <div id="board-area"></div>
  <details class="disclosure"><summary>What leaves Mailroom</summary><ul><li>Read covers all mail in one inbox that passes its filter. There are no per-label or per-sender limits.</li><li>Mail an assistant reads reaches that assistant’s AI provider under its terms. Mailroom doesn’t record which provider that is.</li><li>The sensitive-mail filter is per inbox and heuristic. It can miss sensitive mail, and binary attachment contents are unscanned. Each assistant’s mail policy sets whether it can download them.</li><li>Experimental Draft, Organise and Send need the inbox to allow them and their own tick on a cable. Text only: no attachments, trash or permanent delete. Sending can’t be recalled; if completion is uncertain, History says so. The assistant’s mail policy caps sends per hour and can limit recipient domains.</li><li>Unplugging or disconnecting stops future access through Mailroom. It can’t recall mail already returned or stop onward sharing through other tools.</li></ul></details>
  </main>
  <footer><span>Nothing is wired until you wire it. An assistant gets only the permissions on its cable.</span><span id="updated">Owner access only</span></footer>
  <div id="pop" class="pop" role="dialog" aria-modal="false" aria-labelledby="pop-title" hidden></div>
  <dialog id="drawer" class="drawer" aria-labelledby="drawer-title"></dialog>
  <dialog id="modal" class="modal" aria-labelledby="modal-title"></dialog>
  <div id="toast" class="toast" role="status" hidden></div>
  <div id="announcement" class="visually-hidden" role="status" aria-live="polite" aria-atomic="true"></div>
  <noscript><p class="message error">JavaScript is required to load and change access. Nothing changes without it.</p></noscript>` : `
  <header class="top"><div class="brand"><span class="mark" aria-hidden="true"></span>Mailroom</div></header>
  <main class="login"><h1>Owner access</h1><p class="muted">Sign in to manage connected inboxes and assistant access.</p><form id="login-form"><label for="owner-token">Owner sign-in key</label><input id="owner-token" type="password" autocomplete="current-password" required maxlength="128"><p class="small muted">Use your dedicated dashboard key. Assistant keys can’t sign in here.</p><button class="primary" type="submit">Sign in</button></form><p id="message" class="message" role="status" aria-live="polite" hidden></p></main>`;
  return `<!doctype html><html lang="en-AU" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mailroom · Owner dashboard</title><style nonce="${nonce}">${styles}</style></head><body><div class="wrap">${shell}</div><script nonce="${nonce}">${dashboardScript}</script></body></html>`;
}
