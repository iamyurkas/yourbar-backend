import { comparisonScript } from "./admin-comparison.js";
const ADMIN_TITLE = "YourBar Community Moderation";

function adminStyles(): string {
  return `
    :root { color-scheme: light; --ink:#17221c; --muted:#68746d; --line:#dfe6e1; --paper:#fff; --wash:#f4f7f5; --brand:#215c3d; --brand-dark:#153e2a; --brand-soft:#e7f2eb; --danger:#a43d3d; --danger-soft:#fbecec; --amber:#9a6516; --shadow:0 18px 50px rgba(24,50,35,.1); }
    * { box-sizing:border-box; }
    body { margin:0; min-width:320px; background:var(--wash); color:var(--ink); font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
    button,textarea { font:inherit; }
    button { cursor:pointer; }
    button:disabled { cursor:not-allowed; opacity:.55; }
    .shell { min-height:100vh; display:grid; grid-template-columns:252px minmax(0,1fr); }
    .sidebar { position:sticky; top:0; height:100vh; padding:28px 22px; background:var(--brand-dark); color:#fff; display:flex; flex-direction:column; }
    .brand { display:flex; gap:12px; align-items:center; margin-bottom:42px; }
    .brand-mark { width:42px; height:42px; border-radius:13px; display:grid; place-items:center; background:#fff; color:var(--brand-dark); font-size:23px; box-shadow:0 8px 18px rgba(0,0,0,.18); }
    .brand strong { display:block; font-size:18px; letter-spacing:-.02em; }
    .brand span { display:block; margin-top:2px; color:#b9d0c2; font-size:12px; }
    .nav-label { margin:0 10px 10px; color:#8fb09b; font-size:10px; font-weight:800; letter-spacing:.14em; text-transform:uppercase; }
    .nav { display:grid; gap:7px; }
    .nav button { width:100%; border:0; border-radius:11px; padding:12px 13px; color:#d9e6de; background:transparent; display:flex; align-items:center; justify-content:space-between; text-align:left; }
    .nav button:hover { background:rgba(255,255,255,.07); }
    .nav button.active { color:#fff; background:rgba(255,255,255,.13); font-weight:750; }
    .count { min-width:28px; padding:3px 8px; border-radius:999px; background:rgba(255,255,255,.11); text-align:center; font-size:12px; }
    .nav button.active .count { background:#fff; color:var(--brand-dark); }
    .sidebar-foot { margin-top:auto; padding:14px; border:1px solid rgba(255,255,255,.12); border-radius:12px; color:#b9d0c2; font-size:12px; line-height:1.55; }
    main { min-width:0; padding:34px clamp(22px,4vw,58px) 60px; }
    .topbar { display:flex; align-items:flex-start; justify-content:space-between; gap:20px; margin-bottom:26px; }
    .eyebrow { margin:0 0 7px; color:var(--brand); font-size:11px; font-weight:850; letter-spacing:.13em; text-transform:uppercase; }
    h1 { margin:0; font-family:Georgia,"Times New Roman",serif; font-size:clamp(30px,4vw,44px); line-height:1.05; letter-spacing:-.035em; }
    .subtitle { margin:10px 0 0; color:var(--muted); font-size:14px; }
    .refresh { border:1px solid var(--line); border-radius:10px; padding:10px 14px; background:var(--paper); color:var(--ink); font-weight:700; box-shadow:0 2px 7px rgba(20,45,30,.04); }
    .refresh:hover { border-color:#b8c8be; background:#fbfdfb; }
    .status { min-height:20px; margin-bottom:16px; color:var(--muted); font-size:13px; }
    .status.error { color:var(--danger); }
    .grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(285px,1fr)); gap:18px; }
    .card { min-width:0; overflow:hidden; border:1px solid var(--line); border-radius:17px; background:var(--paper); box-shadow:0 5px 18px rgba(25,55,37,.045); transition:transform .16s ease,box-shadow .16s ease,border-color .16s ease; }
    .card:hover { transform:translateY(-2px); border-color:#c6d4cb; box-shadow:0 12px 30px rgba(25,55,37,.09); }
    .card-image { position:relative; aspect-ratio:16/9; background:linear-gradient(145deg,#dce9e0,#eef4f0); overflow:hidden; display:grid; place-items:center; color:#6f8778; font-size:34px; }
    .card-image img { width:100%; height:100%; object-fit:cover; }
    .badge { position:absolute; top:12px; left:12px; padding:5px 9px; border-radius:999px; background:rgba(255,255,255,.92); color:var(--brand-dark); font-size:10px; font-weight:850; letter-spacing:.08em; text-transform:uppercase; backdrop-filter:blur(8px); }
    .card-body { padding:18px; }
    .card h2 { margin:0 0 7px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-family:Georgia,"Times New Roman",serif; font-size:23px; letter-spacing:-.025em; }
    .author { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--muted); font-size:12px; }
    .meta { margin:17px 0; padding:13px 0; border-top:1px solid #edf1ee; border-bottom:1px solid #edf1ee; display:flex; gap:8px; flex-wrap:wrap; color:#526158; font-size:11px; }
    .meta span { padding:5px 8px; border-radius:7px; background:#f3f6f4; }
    .review { width:100%; border:0; border-radius:10px; padding:11px 14px; background:var(--brand); color:#fff; font-weight:800; }
    .review:hover { background:var(--brand-dark); }
    .empty,.loading { grid-column:1/-1; min-height:300px; border:1px dashed #cbd7cf; border-radius:17px; display:grid; place-items:center; padding:34px; text-align:center; color:var(--muted); background:rgba(255,255,255,.55); }
    .empty p { max-width:680px; margin:8px auto 0; line-height:1.6; }
    .empty code { padding:2px 5px; border-radius:5px; background:#eef3f0; color:var(--brand-dark); font-size:.92em; }
    .empty strong { display:block; margin-bottom:7px; color:var(--ink); font-family:Georgia,"Times New Roman",serif; font-size:24px; }
    .pager { display:flex; justify-content:center; margin-top:24px; }
    .pager button { border:1px solid var(--line); border-radius:10px; padding:10px 18px; background:var(--paper); color:var(--ink); font-weight:750; }
    dialog { width:min(980px,calc(100% - 28px)); max-height:calc(100vh - 28px); padding:0; border:0; border-radius:20px; background:var(--paper); box-shadow:var(--shadow); }
    dialog::backdrop { background:rgba(10,25,16,.66); backdrop-filter:blur(4px); }
    .dialog-head { position:sticky; top:0; z-index:2; padding:18px 22px; border-bottom:1px solid var(--line); background:rgba(255,255,255,.95); display:flex; align-items:center; justify-content:space-between; gap:16px; }
    .dialog-head strong { font-family:Georgia,"Times New Roman",serif; font-size:22px; }
    .close { width:36px; height:36px; border:1px solid var(--line); border-radius:50%; background:#fff; color:var(--ink); font-size:19px; }
    .detail { display:grid; }
    .detail-main { min-width:0; padding:25px; border-right:1px solid var(--line); }
    .detail-side { padding:25px; background:#fafcfb; }
    .hero { position:relative; width:100%; height:clamp(230px,42vw,420px); margin-bottom:24px; border-radius:14px; overflow:hidden; background:#fff; display:grid; place-items:center; color:#6f8778; font-size:48px; }
    .hero img,.ingredient-image img { position:absolute; inset:0; display:block; width:100%; height:100%; max-width:100%; max-height:100%; object-fit:contain; object-position:center; }
    .ingredient-image img { padding:3px; }
    .detail h2 { margin:0 0 8px; font-family:Georgia,"Times New Roman",serif; font-size:34px; line-height:1.08; }
    .description { margin:0; color:var(--muted); line-height:1.65; }
    .description strong,.ingredient strong,.instructions strong { color:inherit; font-weight:800; }
    .description em,.ingredient em,.instructions em { color:inherit; font-style:italic; }
    .section { margin-top:27px; }
    .section h3 { margin:0 0 12px; font-size:12px; letter-spacing:.11em; text-transform:uppercase; }
    .ingredient { padding:11px 0; border-bottom:1px solid #edf1ee; display:flex; align-items:center; justify-content:space-between; gap:18px; }
    .ingredient:last-child { border-bottom:0; }
    .ingredient-content { min-width:0; flex:1; display:flex; align-items:center; gap:12px; }
    .ingredient-image { position:relative; width:52px; height:52px; flex:none; overflow:hidden; border:1px solid var(--line); border-radius:10px; background:#fff; display:grid; place-items:center; color:#6f8778; font-size:21px; }
    .ingredient-info { min-width:0; }
    .ingredient-name { font-weight:700; }
    .ingredient small { display:block; margin-top:3px; color:var(--muted); }
    .amount { flex:none; color:var(--brand); font-weight:800; }
    .instructions { margin:0; padding-left:20px; color:#46534b; line-height:1.7; }
    .instructions li + li { margin-top:8px; }
    .facts { display:grid; gap:13px; }
    .fact { padding-bottom:12px; border-bottom:1px solid var(--line); }
    .fact span { display:block; margin-bottom:4px; color:var(--muted); font-size:10px; font-weight:800; letter-spacing:.09em; text-transform:uppercase; }
    .fact strong { word-break:break-word; font-size:13px; }
    .tags { display:flex; flex-wrap:wrap; gap:6px; }
    .tag { padding:5px 8px; border-radius:999px; background:var(--brand-soft); color:var(--brand); font-size:11px; font-weight:750; }
    .change-banner { margin:0 0 20px; padding:14px 16px; border:1px solid #e6cf9d; border-radius:12px; background:#fff8e8; color:#6f4b12; font-size:13px; line-height:1.5; }
    .change { padding:12px; border:1px solid var(--line); border-radius:10px; background:#fff; }
    .change-values { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
    .change-value { min-width:0; padding:8px; border-radius:7px; background:#f5f7f6; color:#536159; font-size:11px; white-space:pre-wrap; overflow-wrap:anywhere; }
    label { display:block; margin:24px 0 8px; font-size:12px; font-weight:800; }
    textarea { width:100%; min-height:94px; resize:vertical; padding:11px 12px; border:1px solid #cbd6cf; border-radius:10px; background:#fff; color:var(--ink); line-height:1.5; }
    textarea:focus { outline:3px solid rgba(33,92,61,.12); border-color:var(--brand); }
    .reason-wrap[hidden] { display:none; }
    .actions { border-top:1px solid var(--line); background:rgba(250,252,251,.97); display:flex; justify-content:flex-end; gap:10px; }
    .actions button { border:0; border-radius:10px; padding:12px 14px; font-weight:850; }
    .reject { background:var(--danger-soft); color:var(--danger); }
    .approve { background:var(--brand); color:#fff; }
    .confirm-reject { background:var(--danger); color:#fff; grid-column:1/-1; }
    .delete-published,.delete-rejected { width:100%; margin-top:18px; border:1px solid #efcaca; border-radius:10px; padding:11px 14px; background:var(--danger-soft); color:var(--danger); font-weight:850; }
    .delete-published:hover,.delete-rejected:hover { background:#f7dede; }
    .toast { position:fixed; right:24px; bottom:24px; z-index:20; max-width:380px; padding:13px 16px; border-radius:11px; background:var(--brand-dark); color:#fff; box-shadow:var(--shadow); font-size:13px; transform:translateY(20px); opacity:0; pointer-events:none; transition:.2s ease; }
    .toast.show { transform:none; opacity:1; }
    .toast.error { background:#7b2d2d; }
    .tools,.signals {display:flex;flex-wrap:wrap;gap:7px;align-items:center;margin:12px 0;font-size:13px}
    .tools button,select,input,.reveal {background:white;color:var(--ink);font:inherit;padding:10px;border:1px solid #bccdc1;border-radius:9px;max-width:100%}
    .tools input[type=search]{flex:1;min-width:160px}
    .tools input[type=checkbox]{width:21px;height:21px;accent-color:var(--brand)}
    .tools .quick,#approve {background:var(--brand);color:white}
    .tools button[aria-pressed=true]{outline:2px solid var(--brand);outline-offset:1px}
    button:disabled{opacity:.55;cursor:default}
    .chip {background:#eef1ef;color:#45534a;border-radius:6px;font-size:12px;font-weight:650;padding:5px 7px}
    .chip.clear {background:#def4e6;color:#145431}
    .chip.flagged,.chip.historical {background:#ffe1df;color:#922220}
    .chip.incomplete,.chip.video,.chip.error {background:#fff0cf;color:#774800}
    .chip.processing {background:#e2efff;color:#174a89}
    .card-image {aspect-ratio:auto;height:112px}
    .card-body {padding:14px}.card-body .tools{margin-bottom:0}
    .reveal{font:600 13px system-ui;color:#802826}.ingredient-image .reveal{padding:6px 2px;font-size:11px}
    #assessment,#report,.detail,.card{overflow-wrap:anywhere}
    #assessment {padding-bottom:16px;margin-bottom:16px;border-bottom:1px solid var(--line);font-size:14px}
    #assessment summary {cursor:pointer;margin:12px 0}
    #assessment .fact {margin:8px 0}
    #feedback {padding-top:8px}
    @media (max-width:780px) { .shell{display:block}.sidebar{position:static;height:auto;padding:18px}.brand{margin-bottom:18px}.nav-label,.sidebar-foot{display:none}.nav{grid-template-columns:repeat(3,1fr)}.nav button{padding:10px 8px;font-size:12px}.nav button span:first-child{overflow:hidden;text-overflow:ellipsis}.count{display:none}main{padding:24px 16px 45px}.topbar{align-items:center}.subtitle{display:none}.detail{display:block}.detail-main{border-right:0;border-bottom:1px solid var(--line)}.dialog-head{padding:15px 17px}.detail-main,.detail-side{padding:18px}.grid{grid-template-columns:1fr}}
    #review-dialog[open]{width:min(1180px,calc(100% - 24px));max-height:calc(100dvh - 24px);display:flex;flex-direction:column;overflow:hidden}
    .dialog-head strong{overflow-wrap:anywhere;max-height:3em;overflow:auto}
    .dialog-head,.actions{flex:none}
    .close{flex:none}
    .dialog-head .chip{margin-left:auto;border:0;flex-shrink:0;min-height:36px}
    .dialog-head .chip:focus-visible{outline:2px solid currentColor}
    .detail:focus-visible{outline:2px solid var(--brand);outline-offset:-3px}
    #dialog-content{min-height:0;display:flex;flex-direction:column}
    #dialog-content>.change-banner{margin:0;flex:none}
    .detail{grid-template-columns:minmax(0,1fr) minmax(310px,32%);overflow:auto;overscroll-behavior:contain}
    .detail-main,.detail-side{min-width:0;padding:20px}
    .detail-side{font-size:14px}
    .detail-side h3{margin:0}
    .detail-side label{margin:14px 0 6px}
    .detail-side textarea{min-height:70px}
    .detail-side .facts{grid-template-columns:1fr 1fr;gap:10px}
    .detail-side .fact{min-width:0}
    .fact span,.change-value b{color:#526158}
    .detail summary{cursor:pointer;font-weight:700;padding:10px 0}
    #assessment{margin-bottom:12px;padding-bottom:6px}
    #assessment summary{margin:0}
    .danger-menu{color:#913232;margin-top:12px;border-top:1px solid var(--line)}
    .danger-menu button{margin:0}
    #dialog-content .actions{padding:12px 20px}
    .actions button{min-width:155px}
    .comparison h2{font-size:26px;margin-bottom:18px}
    .change{margin-bottom:12px}
    .change h3{margin:0 0 10px;font-size:15px;line-height:1.65}
    .change h3 span{display:inline-block;font-size:12px;margin-right:10px;padding:2px 8px;border-radius:6px;color:#724702;background:#fff0cf}
    .Added h3 span{color:#145431;background:#def4e6}
    .Removed h3 span{color:#922220;background:#ffe1df}
    .change-values{grid-template-columns:repeat(2,minmax(0,1fr))}
    .change-value{font-size:14px;line-height:1.55;color:var(--ink);padding:12px}
    .change-value b{display:block;font-size:11px;text-transform:uppercase;letter-spacing:.08em;margin-bottom:6px}
    .change-value:last-child{background:#edf5ef}
    mark{background:#ffe4a6;color:#442f0b}
    .preview{height:clamp(165px,32vh,340px);display:grid;place-items:center;background:white;border-radius:8px;text-align:center;color:#536159}
    .zoom{position:absolute;inset:0;border:0;background:white;cursor:zoom-in;padding:0;border-radius:8px}
    .zoom:focus-visible{outline:3px solid var(--brand);outline-offset:-3px}
    .preview{position:relative}
    .hero>span{font-size:18px}
    .zoom img,.stage img{width:100%;height:100%;object-fit:contain;display:block;border-radius:8px}
    .preview .zoom:after,.hero .zoom:after{content:'⤢ Enlarge';position:absolute;right:8px;bottom:8px;padding:6px 9px;background:#153e2aeb;color:white;border-radius:7px;font-size:13px}
    .lightbox{width:min(1080px,94vw)}
    .stage{height:calc(90dvh - 165px);background:#11251a}
    .lightbox .tools{justify-content:center}
    .full{border-top:1px solid var(--line);color:var(--brand)}
    .full-recipe{color:var(--ink)}
    .full-recipe .ingredient{flex-wrap:wrap}
    .ingredient-content{max-width:100%;flex:1 1 160px}
    .ingredient .ingredient .ingredient{display:block}
    .ingredient .ingredient .ingredient .ingredient-content{display:block}
    @media(max-width:780px){
      #review-dialog[open]{width:100%;max-width:100%;max-height:100dvh;border-radius:12px}
      .detail-main,.detail-side{padding:14px}
      .comparison h2{font-size:22px}
      .change{padding:9px}
      .change-value{padding:8px}
      .change-values:has(.preview){grid-template-columns:1fr}
      .preview{height:clamp(135px,21dvh,230px)}
      #dialog-content .actions{padding:10px 12px max(10px,env(safe-area-inset-bottom))}
      .actions button{min-width:0;flex:1;font-size:14px;padding:12px 5px}
      .dialog-head strong{font-size:19px}
    }
`;
}

function dashboardScript() {
  return String.raw`
    const $=selector=>document.querySelector(selector);
    const api='/api/admin/community/submissions';
    const labels={all:'Pending',clear:'AI clear',flagged:'Flagged',incomplete:'Incomplete',pending:'Not screened',processing:'Processing',error:'Errors',video:'Video review',historical:'Historical findings',create:'New recipes',update:'Recipe updates'};
    const messages={
      image_origin:'Image is hosted outside the configured environment.',image_missing:'Image could not be retrieved.',
      provider_auth:'Moderation provider authentication failed.',rate_limited:'Moderation service rate limit reached.',
      video_requires_manual_review:'Video requires administrator review.',screening_required:'This recipe has not been screened yet.',
      missing_key:'Provider credentials are missing.',storage_unavailable:'Screening storage unavailable. Check the migration.',
      image_count:'More than three photos require manual review.',image_url:'Unsupported image address.',
      image_checksum:'Image content does not match its address.',image_budget:'Image processing limit reached.',
      stale_attempt:'Processing timed out.',disabled:'Disabled',not_applicable:'Not applicable',pending_review:'Review required',
      current_safety_finding:'Current safety concern',historical_safety_finding:'Previous safety concern',
      unsupported_video_url:'Unsupported video link',unresolved_video_link:'Unresolved short link',
      image_format:'Unsupported image format.',image_expired:'Image access expired.',image_unavailable:'Image temporarily unavailable.',
      provider_rejected:'Provider rejected the request.',provider_unavailable:'Screening service unavailable.',invalid_response:'Invalid provider response.',
      size_limit:'Screening size limit exceeded.',timeout:'Screening timed out.',network:'Network error.',
      configure:'Configuration change required',wait:'Wait before retrying',manual_review:'Manual review required',
      none:'Retry unavailable',retry:'Available',youtube:'YouTube',instagram:'Instagram',tiktok:'TikTok',unknown:'Unknown platform'
    };
    function label(code){
      return messages[code]||labels[code]||String(code||'—').replaceAll('_',' ').replace(/^./,c=>c.toUpperCase());
    }
    function chip(key,text){
      const icon=({clear:'✓',flagged:'⚠',historical:'⚠',video:'▷',processing:'◷',incomplete:'!',error:'!'})[key]||'·';
      return node('span',{class:'chip '+key,text:icon+' '+text});
    }
    function indicators(a){
      const tags=node('div',{class:'signals'});
      if(a.currentFlagged)tags.append(chip('flagged','Flagged'));
      if(a.historicalFindings.length)tags.append(chip('historical','Historical findings'));
      if(a.status!=='flagged'||!a.flagged)tags.append(chip(a.status,label(a.status)));
      tags.append(chip(a.textStatus,'Text · '+label(a.textStatus)),
        chip(a.imageStatus,'Photos '+a.imagesChecked+'/'+a.imagesExpected+' · '+label(a.imageStatus)),
        a.hasVideo?chip('video',label(a.videoPlatform)+' · Review required'):chip('neutral','No video'));
      if(a.hasVideo&&a.videoKind!=='video')tags.append(chip('video',a.videoKind==='short_link'?'Unresolved link':'Unsupported link'));
      return tags;
    }
    function imageBox(recipe,className,a=state.selected.aiModeration){
      const box=node('div',{class:className});
      const fallback=()=>box.replaceChildren(node('span',{text:(className==='preview'||(className==='hero'&&recipe.imageUrl))?'Photograph unavailable':'🍸',title:recipe.imageUrl?'Image unavailable':'No photo'}));
      const url=recipe.imageUrl;
      if(typeof url!=='string'||!/^https:\/\/[a-z0-9.-]+\/images\/[a-f0-9]{64}\.(jpg|png|webp)$/.test(url)||
        !(url.startsWith(location.origin+'/images/')||(config.allowProductionPhotos&&url.startsWith('https://api.yourbar.app/images/')))){fallback();return box;}
      const show=()=>{
        const image=node('img',{src:url,alt:recipe.name||'Photograph',loading:'lazy',referrerpolicy:'no-referrer',onerror:fallback});
        if(className==='card-image'){box.replaceChildren(image);return;}
        const zoom=node('button',{class:'zoom','aria-label':'Enlarge '+image.alt,onclick:()=>enlarge(zoom)},[image]);
        const focused=box.contains(document.activeElement);
        box.replaceChildren(zoom);
        if(focused)zoom.focus();
      };
      if(a?.imageStatus==='clear'&&!a.flagged)show();
      else box.append(node('button',{class:'reveal',text:className==='ingredient-image'?'Reveal':a?'⚠ Reveal hidden photo':'Reveal published photo',
        title:'Sensitive or unchecked photo','aria-label':'Reveal sensitive or unchecked photo · '+recipe.name,onclick:show}));
      return box;
    }
    const chosen=new Set();
    let busy=false, generation=0, detailId=0, cursor=null, previous=[];
    const eligible=item=>item.status==='pending'&&item.submissionType==='create'&&!!item.aiModeration.approvalVersion;
    function sync(){
      $('#selected').textContent=chosen.size+' selected';
      $('#approve').disabled=busy||!chosen.size;
      $('#select').disabled=busy||!state.items.some(eligible);
      $('#clear').disabled=busy||!chosen.size;
      for(const input of grid.querySelectorAll('input')){
        input.checked=chosen.has(input.value);
        input.disabled=busy;
      }
      for(const b of grid.querySelectorAll('.quick'))b.disabled=busy;
    }
    async function publish(items){
      if(busy||!items.length||!confirm('Approve and publish '+items.length+' recipe(s)?'))return;
      busy=true;sync();
      try{
        const {results}=await request(api+'/bulk-approve',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({items:items.map(i=>({id:i.id,recipeChecksum:i.recipeChecksum,approvalVersion:i.aiModeration.approvalVersion}))})});
        const failed=results.filter(r=>!r.approved);
        $('#report').textContent=(results.length-failed.length)+' published. '+failed.map(r=>items.find(i=>i.id===r.id).recipe.name+' — '+r.reason).join(' · ');
        await reset();
      }catch(e){$('#report').textContent=e.message+' Refresh to verify publication.';}
      finally{busy=false;sync();}
    }
    function render(){
      grid.replaceChildren();
      for(const item of state.items){
        const recipe=item.recipe, a=item.aiModeration;
        const media=imageBox(recipe,'card-image',a);
        media.append(node('span',{class:'badge',text:item.submissionType==='update'?'Update':'New'}));
        const body=node('div',{class:'card-body'},[
          node('h2',{text:recipe.name}),node('div',{class:'author',text:item.googleLogin}),
          node('div',{class:'meta',text:date(item.createdAt)+' · '+recipe.ingredients.length+' ingredients · '+recipeMethod(recipe)}),
          indicators(a)]);
        if(item.publishedRecipe)body.append(node('p',{text:ratingText(item.publishedRecipe)}));
        const actions=node('div',{class:'tools'},[node('button',{text:'Review recipe',onclick:()=>openSubmission(item.id)})]);
        if(eligible(item)){
          actions.prepend(node('input',{type:'checkbox',value:item.id,'aria-label':'Select '+recipe.name,onchange:e=>{
            if(e.target.checked)chosen.add(item.id);else chosen.delete(item.id);sync();
          }}));
          actions.append(node('button',{class:'quick',text:'Approve',onclick:()=>publish([item])}));
        }
        body.append(actions);
        grid.append(node('article',{class:'card'},[media,body]));
      }
      sync();
    }
    function reset(){previous=[];return load(null);}
    async function load(next=cursor){
      const seq=++generation;
      chosen.clear();state.items=[];render();setStatus('Loading…');
      $('#load-more').hidden=$('#back').hidden=true;
      const params=new URLSearchParams({dashboard:'1',status:state.status,limit:'8',sort:$('#sort').value,
        q:$('#search').value,filter:state.status==='pending'?$('#filter').value:'all'});
      if(next)params.set('cursor',next);
      try{
        const data=await request(api+'?'+params);
        if(seq!==generation)return;
        if(!data.items.length&&next)return reset();
        state.items=data.items;state.nextCursor=data.nextCursor;cursor=next;
        for(const key of ['pending','approved','rejected'])$('[data-count="'+key+'"]').textContent=data.counts[key==='pending'?'all':key];
        $('#summary').replaceChildren(...Object.keys(labels).slice(0,8).map(key=>node('button',{
          class:'chip '+key,text:labels[key]+'  '+data.counts[key],'aria-pressed':$('#filter').value===key,
          onclick:()=>{$('#filter').value=key;reset();}
        })));
        $('#load-more').hidden=!data.nextCursor;$('#back').hidden=!previous.length;
        setStatus(data.items.length?'Page '+(previous.length+1)+' · '+data.items.length+' shown':'No matching submissions');
        render();
      }catch(e){if(seq===generation){setStatus(e.message,true);grid.replaceChildren([401,403].includes(e.status)?authHelp(e.message):emptyState('Could not load submissions',e.message));}}
    }
    function assessment(item){
      const a=item.aiModeration;
      const section=node('section',{id:'assessment',tabindex:'-1'},[node('h3',{text:'AI moderation'}),indicators(a),
        fact('Current findings',a.currentFlagged?a.categories.join(', ')||'Flagged':'None recorded'),
        fact('Historical findings',a.historicalFindings.map(f=>f.item+' · '+f.category+' (attempt '+f.attempt+')').join(', ')||'None recorded'),
        fact('Review reasons',a.reviewReasons.map(label).join(' · ')||'None')]);
      const technical=node('details',{class:'technical'},[node('summary',{text:'Technical details'}),
        fact('Provider / model',[a.provider,a.model].filter(Boolean).join(' / ')),
        fact('Last screening',date(a.completedAt||a.updatedAt)),fact('Attempts',String(a.attempt||0)),
        fact('Recipe ID',item.publishedRecipe?.id||item.targetRecipeId),fact('Checksum',item.recipeChecksum),
        item.publishedRecipe?fact('Published checksum',item.publishedRecipe.recipeChecksum):null,
        item.publishedRecipe?fact('Overall rating',ratingText(item.publishedRecipe)):null,
        fact('Submission type',item.submissionType==='update'?'Recipe update':'New recipe'),fact('Status',item.status)]);
      if(a.retryAction!=='none'&&a.retryAction!=='retry')section.append(fact('Retry',label(a.retryAction)+(a.retryAfter?' · '+date(a.retryAfter):'')));
      if(a.errorCode&&!a.reviewReasons.includes(a.errorCode))section.append(fact('Error',label(a.errorCode)));
      if(a.hasVideo){
        section.append(node('p',{text:'Approval publishes the entire recipe including this video link.'}));
        if(a.videoUrl&&a.videoUrl.startsWith('https://'))section.append(node('a',{href:a.videoUrl,target:'_blank',rel:'noopener noreferrer',text:'Open submitted video ↗'}));
        else section.append(node('p',{text:item.recipe.video}));
      }
      const scores=node('details',{},[node('summary',{text:'Category scores · model signals, not probabilities'})]);
      for(const c of a.checks)scores.append(fact(c.item,c.error?label(c.error):Object.entries(c.verdict?.scores||{}).map(([k,v])=>k+' '+v).join(' · ')));
      if(a.checks.length)technical.append(scores);
      section.append(technical);
      if(item.status==='pending'&&a.canRetry&&a.retryAction==='retry'&&!a.screeningActive&&
        (a.attemptStatus!=='processing'||a.stale)&&!(Date.parse(a.retryAfter)>Date.now())){
        const button=node('button',{class:'review',text:a.attempt?'Retry screening':'Run screening',onclick:()=>screenItem(item,button)});
        section.append(button,node('div',{id:'feedback',role:'status'}));
      }
      return section;
    }
    function refreshDetail(item,message){
      const notes=$('#moderator-notes')?.value;
      const reason=$('#rejection-reason')?.value;
      renderDetail(state.selected=item);
      if(notes&&!$('#moderator-notes')){
        $('.detail-side').append(node('label',{for:'moderator-notes',text:'Unsaved notes (copy before closing)'}),
          node('textarea',{id:'moderator-notes',readonly:''}));
      }
      if(notes)$('#moderator-notes').value=notes;
      if(reason&&$('#rejection-reason'))$('#rejection-reason').value=reason;
      if(message){
        const alert=node('p',{role:'alert',tabindex:'-1',class:'change-banner',text:message});
        $('#dialog-content').prepend(alert);alert.focus();
      }
    }
    async function refreshConflict(seq,path){
      try{
        const updated=await request(path);
        if(seq!==detailId)return;
        refreshDetail(updated,updated.status==='pending'
          ?'Review changed. Check the latest findings before deciding again.'
          :'This submission has already been reviewed.');
        load();
      }catch(e){
        if(seq===detailId)toast(e.message+' Reopen this review before deciding.',true);
      }
    }
    async function screenItem(item,button){
      const seq=detailId, path=api+'/'+encodeURIComponent(item.id);
      const feedback=$('#feedback');
      button.disabled=true;feedback.textContent='Processing…';
      const approve=$('.actions .approve');
      if(approve)approve.disabled=true;
      item.aiModeration.screeningActive=true;
      try{
        await request(path+'/ai-moderation/retry',{method:'POST',signal:AbortSignal.timeout(10000)});
        const deadline=Date.now()+30000;
        while(Date.now()<deadline){
          await new Promise(resolve=>setTimeout(resolve,2500));
          if(seq!==detailId)return;
          if(Date.now()>=deadline)break;
          const updated=await request(path,{signal:AbortSignal.timeout(Math.min(5000,deadline-Date.now()))});
          if(seq!==detailId)return;
          if(updated.aiModeration.attemptStatus==='processing'&&!updated.aiModeration.stale)continue;
          refreshDetail(updated,'Screening complete. Review the updated findings before deciding.');
          load();return;
        }
        feedback.textContent='Screening is taking longer than expected. Reopen to check progress.';
      }catch(e){
        if(seq!==detailId)return;
        if(e.status===409)return refreshConflict(seq,path);
        feedback.textContent=e.message+' Reopen the review to check availability.';
      }
    }
    async function openSubmission(id){
      const seq=++detailId;
      $('.dialog-head .chip')?.remove();
      $('#dialog-title').textContent='Recipe review';
      dialog.showModal();$('#dialog-content').replaceChildren(node('div',{class:'loading',text:'Loading recipe…'}));
      try{
        const item=await request(api+'/'+encodeURIComponent(id));
        if(seq===detailId)renderDetail(state.selected=item);
      }catch(e){if(seq===detailId){dialog.close();toast(e.message,true);}}
    }
  `;
}

function adminScript(): string {
  return `
    const config=window.__YOURBAR_ADMIN_CONFIG__||{};
    const state={status:'pending',items:[],nextCursor:null,selected:null};
    const grid=document.querySelector('#grid'); const statusLine=document.querySelector('#status-line'); const dialog=document.querySelector('#review-dialog');
    const escapeText=(value)=>value==null?'':String(value);
    const date=(value)=>value?new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(new Date(value)):'—';
    const recipeMethod=(r)=>r.methodName||(typeof r.method==='object'&&!Array.isArray(r.method)?r.method.name:Array.isArray(r.method)?r.method.join(', '):r.method)||'Not specified';
    const comparable=(value)=>JSON.stringify(value??null);
    const ratingText=(recipe)=>recipe&&Number(recipe.ratingCount)>0?(Number(recipe.averageRating||0).toFixed(1).replace(/\.0$/,'')+' ★ ('+recipe.ratingCount+' rating'+(recipe.ratingCount===1?'':'s')+')'):'No ratings yet';
    ${comparisonScript()}
    function node(tag,attrs={},children=[]){const el=document.createElement(tag);for(const [key,value] of Object.entries(attrs)){if(key==='class')el.className=value;else if(key==='text')el.textContent=escapeText(value);else if(key.startsWith('on'))el.addEventListener(key.slice(2),value);else if(value!=null)el.setAttribute(key,String(value));}for(const child of [].concat(children))if(child)el.append(child);return el;}
    function inlineMarkup(value){const fragment=document.createDocumentFragment();const text=escapeText(value);const pattern=/\\*\\*([^*\\n]+)\\*\\*|\\*([^*\\n]+)\\*/g;let offset=0;for(const match of text.matchAll(pattern)){if(match.index>offset)fragment.append(document.createTextNode(text.slice(offset,match.index)));fragment.append(node(match[1]!==undefined?'strong':'em',{text:match[1]??match[2]}));offset=match.index+match[0].length;}if(offset<text.length)fragment.append(document.createTextNode(text.slice(offset)));return fragment;}
    function formattedNode(tag,attrs,value){return node(tag,attrs,[inlineMarkup(value)]);}
    function setStatus(message,error=false){statusLine.textContent=message;statusLine.className='status'+(error?' error':'');}
    function toast(message,error=false){const el=document.querySelector('#toast');(dialog.open?dialog:document.body).append(el);el.textContent=message;el.className='toast show'+(error?' error':'');clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.className='toast',3200);}
    function emptyState(title,message){const empty=node('div',{class:'empty'});empty.append(node('div',{},[node('strong',{text:title}),node('p',{text:message})]));return empty;}
    function authHelp(message){const empty=node('div',{class:'empty'});empty.append(node('div',{},[node('strong',{text:'Admin API is not authenticated'}),node('p',{text:message+' Protect /admin, /admin/*, and /api/admin/community/* with the same Cloudflare Access application, then reopen /admin after signing in.'}),node('p',{},[document.createTextNode('For local preview only, run '),node('code',{text:'.dev.vars.staging'}),document.createTextNode(' with AUTH_TEST_MODE=true, apply the local D1 migration, and run the staging environment locally.')])]));return empty;}
    async function request(url,options={}){const headers={...(config.testAdminHeader?{'X-Test-Admin':'true','X-Test-User-Id':'admin-local','X-Test-User-Email':'admin@example.com'}:{}),...(options.headers||{})};const response=await fetch(url,{credentials:'same-origin',...options,headers});const type=response.headers.get('content-type')||'';const body=type.includes('application/json')?await response.json():null;if(!response.ok||!body){const status=response.ok?401:response.status;
      const error=new Error(({401:'Sign in again with Cloudflare Access.',403:'Administrator access required.',409:'Review state changed. Refresh and check eligibility.',429:'Rate limit reached. Wait before trying again.'})[status]||body?.error?.message||('Request failed ('+status+')'));error.status=status;error.code=body?.error?.code;throw error;}return body;}
    function fact(label,value){return node('div',{class:'fact'},[node('span',{text:label}),node('strong',{text:value||'—'})]);}
    function instructionItems(value){const values=Array.isArray(value)?value:String(value||'').split(/\\r?\\n/).filter(Boolean);return values.length?values:['No instructions provided'];}
${dashboardScript()}
    function fullRecipe(r){
      const body=node('div',{class:'full-recipe'},[imageBox(r,'hero'),node('h2',{text:r.name||'Untitled recipe'}),
        formattedNode('p',{class:'description'},r.description||'No description provided.')]);
      function ingredientRow(ingredient,reference=false){
        const info=node('div',{class:'ingredient-info'},[node('div',{class:'ingredient-name',text:ingredient.name||ingredient.id})]);
        for(const [key,value] of Object.entries(ingredient)){
          if(reference&&!['description','tags'].includes(key))continue;
          if(['id','name','amount','unit','unitName','unitId','imageUrl'].includes(key))continue;
          if(Array.isArray(value)&&['substitutes','baseIngredientId','styleIngredientId'].includes(key)){
            info.append(node('small',{text:fieldName(key)}),...value.map(v=>ingredientRow(v,key!=='substitutes')));
          }else info.append(formattedNode('small',{},fieldName(key)+' · '+readable(value)));
        }
        return node('div',{class:'ingredient'},[node('div',{class:'ingredient-content'},[
          imageBox(ingredient,'ingredient-image'),info]),node('div',{class:'amount',text:quantity(ingredient)||'—'})]);
      }
      body.append(node('div',{class:'section'},[node('h3',{text:'Ingredients'}),...r.ingredients.map(i=>ingredientRow(i))]));
      const steps=node('ol',{class:'instructions'});
      for(const step of instructionItems(r.instructions))steps.append(formattedNode('li',{},step));
      body.append(node('div',{class:'section'},[node('h3',{text:'Instructions'}),steps]));
      for(const [key,value] of Object.entries(r)){
        if(['name','description','ingredients','instructions','imageUrl'].includes(key))continue;
        body.append(fact(fieldName(key),readable(value)));
      }
      return body;
    }
    function renderDetail(item){
      const r=item.recipe,update=item.submissionType==='update';
      $('.lightbox')?.close();
      $('#dialog-title').textContent=r.name||'Recipe review';
      $('.dialog-head .chip')?.remove();
      const a=item.aiModeration;
      if(a.flagged||a.hasVideo||a.errorCode){
        $('#dialog-close').before(node('button',{class:'chip '+(a.flagged?'flagged':'incomplete'),
          text:a.flagged?'⚠ Safety findings':a.hasVideo?'Video review':'Check screening',
          onclick:()=>{const panel=$('#assessment');panel.scrollIntoView({block:'start'});panel.focus({preventScroll:true});}}));
      }
      const main=node('div',{class:'detail-main'});
      if(update&&item.publishedRecipe?.recipe){
        const full=node('details',{class:'full'},[node('summary',{text:'Show full recipe'})]);
        full.ontoggle=()=>{if(full.open&&!full.querySelector('.full-recipe'))full.append(fullRecipe(r));};
        main.append(changePanel(item),full);
      }else main.append(fullRecipe(r));
      const side=node('aside',{class:'detail-side'},[assessment(item),
        node('div',{class:'facts'},[fact('Author',item.googleLogin),fact('Submitted',date(item.createdAt))])]);
      if(item.reviewedAt)side.append(node('div',{class:'section'},[node('h3',{text:'Review record'}),
        fact('Status',item.status),fact('Reviewed',date(item.reviewedAt)),fact('Reviewed by',item.reviewedBy),
        item.moderatorNotes?fact('Moderator notes',item.moderatorNotes):null,
        item.rejectionReason?fact('Rejection reason',item.rejectionReason):null]));
      const detail=node('div',{class:'detail',tabindex:'0','aria-label':'Review contents'},[main,side]);
      const container=$('#dialog-content');
      container.replaceChildren(detail);
      if(item.status==='pending'){
        side.append(node('label',{for:'moderator-notes',text:'Moderator notes'}),
          node('textarea',{id:'moderator-notes',maxlength:'2000',placeholder:'Optional internal context…'}),
          node('div',{class:'reason-wrap',id:'reason-wrap',hidden:''},[
            node('label',{for:'rejection-reason',text:'Reason for rejection (optional)'}),
            node('textarea',{id:'rejection-reason',maxlength:'2000',placeholder:'Optionally explain what should be corrected…'})]));
        const actions=node('footer',{class:'actions'},[
          node('button',{class:'reject',text:update?'Reject update':'Reject',onclick:showReject}),
          node('button',{class:'approve',text:update?'Approve update':'Approve',
            disabled:item.aiModeration.screeningActive||!item.reviewVersion?'':null,onclick:()=>moderate('approve')})]);
        container.append(actions);
      }
      if(item.publishedRecipe?.status==='published')side.append(node('details',{class:'danger-menu'},[
        node('summary',{text:'Destructive actions'}),
        node('p',{text:'Deleting removes the published recipe from the feed. Rejecting an update keeps it published.'}),
        node('button',{class:'delete-published',text:'Delete published recipe',onclick:()=>deletePublished(item.publishedRecipe.id)})]));
      if(item.status==='rejected')side.append(node('button',{class:'delete-rejected',text:'Permanently delete rejected recipe',onclick:()=>deleteRejected(item.id)}));
    }
    function showReject(){const wrap=document.querySelector('#reason-wrap');wrap.hidden=false;const actions=document.querySelector('.actions');actions.replaceChildren(node('button',{class:'confirm-reject',type:'button',text:state.selected.submissionType==='update'?'Reject update and keep published recipe':'Confirm rejection',onclick:()=>moderate('reject')}),node('button',{class:'approve',type:'button',text:'Cancel',onclick:()=>refreshDetail(state.selected)}));document.querySelector('#rejection-reason').focus();}
    async function moderate(action){
      const item=state.selected,seq=detailId,path=api+'/'+encodeURIComponent(item.id);
      const decision={action,moderatorNotes:$('#moderator-notes')?.value.trim()||undefined,
        rejectionReason:$('#rejection-reason')?.value.trim()||undefined};
      if(action==='approve'){
        if(item.aiModeration.screeningActive||!item.reviewVersion)return;
        decision.reviewVersion=item.reviewVersion;
        if(item.aiModeration.flagged){
          if(!confirm('Override the current or historical safety findings in this review and publish the complete recipe?'))return;
          decision.acknowledgedReviewVersion=item.reviewVersion;
        }
      }
      const controls=document.querySelectorAll('.actions button:enabled,#assessment button:enabled');
      for(const button of controls)button.disabled=true;
      try{
        await request(path,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(decision)});
        if(seq===detailId)dialog.close();
        toast(action==='approve'?'Recipe approved and published.':'Recipe rejected.');
        await load();
      }catch(error){
        if(seq!==detailId)return;
        if(error.status===409)return refreshConflict(seq,path);
        toast(error.message,true);
        for(const button of controls)button.disabled=false;
      }
    }
    async function deletePublished(recipeId){if(!confirm('Delete published recipe “'+state.selected.publishedRecipe.recipe.name+'”? This removes it from the public feed and rejects any pending updates. To keep it published, cancel and reject only the update.'))return;const button=document.querySelector('.delete-published');if(button)button.disabled=true;try{await request('/api/admin/community/recipes/'+encodeURIComponent(recipeId),{method:'DELETE'});dialog.close();toast('Published recipe deleted.');await load();}catch(error){toast(error.message,true);if(button)button.disabled=false;}}
    async function deleteRejected(submissionId){if(!confirm('Permanently delete this rejected recipe? This removes its submission and moderation record and cannot be undone.'))return;const button=document.querySelector('.delete-rejected');if(button)button.disabled=true;try{await request('/api/admin/community/submissions/'+encodeURIComponent(submissionId),{method:'DELETE'});dialog.close();toast('Rejected recipe permanently deleted.');await load();}catch(error){toast(error.message,true);if(button)button.disabled=false;}}
    document.querySelectorAll('[data-status]').forEach(button=>button.addEventListener('click',()=>{state.status=button.dataset.status;document.querySelectorAll('[data-status]').forEach(item=>item.classList.toggle('active',item===button));document.querySelector('#page-title').textContent=button.dataset.label;$('#pending-tools').hidden=state.status!=='pending';reset();}));
    for(const [value,text] of Object.entries(labels))$('#filter').append(node('option',{value,text:value==='all'?'All pending':text}));
    $('#filter').onchange=$('#sort').onchange=reset;
    let debounce;
    $('#search').oninput=()=>{clearTimeout(debounce);debounce=setTimeout(reset,350)};
    $('#refresh').onclick=()=>load();
    $('#select').onclick=()=>{state.items.filter(eligible).forEach(i=>chosen.add(i.id));sync()};
    $('#clear').onclick=()=>{chosen.clear();sync()};
    $('#approve').onclick=()=>publish(state.items.filter(i=>chosen.has(i.id)));
    $('#load-more').onclick=()=>{previous.push(cursor);load(state.nextCursor)};
    $('#back').onclick=()=>load(previous.pop());
    dialog.addEventListener('close',()=>detailId++);
    document.querySelector('#dialog-close').addEventListener('click',()=>dialog.close());dialog.addEventListener('click',event=>{if(event.target===dialog)dialog.close();});load();`;
}

export function adminPageResponse(options: { allowProductionPhotos?: boolean; testAdminHeader?: boolean } = {}): Response {
  const nonce = crypto.randomUUID().replace(/-/g, "");
  const testAdminHeader = options.testAdminHeader === true;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${ADMIN_TITLE}</title><style nonce="${nonce}">${adminStyles()}</style></head>
<body><div class="shell"><aside class="sidebar"><div class="brand"><div class="brand-mark" aria-hidden="true">🍸</div><div><strong>YourBar</strong><span>Community moderation</span></div></div><p class="nav-label">Submissions</p><nav class="nav" aria-label="Submission status"><button class="active" data-status="pending" data-label="Review queue"><span>Review queue</span><span class="count" data-count="pending">—</span></button><button data-status="approved" data-label="Approved recipes"><span>Approved</span><span class="count" data-count="approved">—</span></button><button data-status="rejected" data-label="Rejected recipes"><span>Rejected</span><span class="count" data-count="rejected">—</span></button></nav><div class="sidebar-foot">Protected moderation workspace.<br>Administrator access is verified by Cloudflare Access.</div></aside>
<main><header class="topbar"><div><p class="eyebrow">Community recipes</p><h1 id="page-title">Review queue</h1><p class="subtitle">Review community submissions before they appear in YourBar.</p></div><button class="refresh" id="refresh" type="button">↻ Refresh</button></header><div class="tools"><input type="search" id="search" aria-label="Search by cocktail or author" placeholder="Cocktail or author" maxlength="200">
<select id="sort" aria-label="Sort"><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="safety">Safety concerns first</option></select></div>
<div id="pending-tools"><div id="summary" class="tools"></div>
<div class="tools"><select id="filter" aria-label="Filter pending submissions"></select><button id="select">Select eligible</button><span id="selected"></span><button id="clear">Clear</button><button id="approve">Approve selected</button></div></div>
<div id="report" role="status"></div><div class="status" id="status-line" aria-live="polite"></div><section class="grid" id="grid" aria-label="Recipe submissions"></section><div class="pager"><button id="back" hidden>Previous</button><button id="load-more" type="button" hidden>Next</button></div></main></div>
<dialog id="review-dialog" aria-labelledby="dialog-title"><div class="dialog-head"><strong id="dialog-title">Recipe review</strong><button class="close" id="dialog-close" type="button" aria-label="Close">×</button></div><div id="dialog-content"></div></dialog><div class="toast" id="toast" role="status" aria-live="polite"></div><script nonce="${nonce}">window.__YOURBAR_ADMIN_CONFIG__={allowProductionPhotos:${!!options.allowProductionPhotos},testAdminHeader:${testAdminHeader ? "true" : "false"}};${adminScript()}</script></body></html>`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src 'self'${options.allowProductionPhotos ? " https://api.yourbar.app" : ""}; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
    },
  });
}
