// Included in the existing nonce-protected admin script. Comparisons produce
// text and media descriptors only. imageBox owns all URL and reveal decisions.
export function comparisonScript(): string {
  return String.raw`
    function readable(value){
      if(value==null)return '';
      if(Array.isArray(value))return value.map(readable).join(' · ');
      if(typeof value==='boolean')return value?'Yes':'No';
      if(typeof value!=='object')return String(value);
      return Object.entries(value).filter(([key])=>key!=='imageUrl')
        .map(([key,v])=>key==='name'?readable(v):fieldName(key)+': '+readable(v)).join(' · ');
    }
    function fieldName(key){
      return key.replace(/([A-Z])/g,' $1').replace(/^./,c=>c.toUpperCase());
    }
    function quantity(i){
      return [i.amount,i.unitName||i.unit||i.unitId].filter(v=>v!=null&&v!=='').join(' ');
    }
    function ingredientTitle(i){
      return [i.name,quantity(i)].filter(Boolean).join(' · ');
    }
    function matchIngredients(left,right){
      // Reserve exact occurrences first. Then pair stable identifiers before
      // falling back to names. Each source row can be consumed just once.
      const available=new Set(left.keys()), matches=right.map(()=>-1);
      const keys=left.map(comparable), next=right.map(comparable);
      const sameName=(a,b)=>a.name&&b.name&&a.name.trim().toLowerCase()===b.name.trim().toLowerCase();
      const sameId=(a,b)=>a.id&&a.id===b.id;
      const compatible=(a,b)=>!a.id||!b.id||a.id===b.id;
      const passes=[
        (a,b,i,j)=>keys[i]===next[j],
        (a,b)=>sameId(a,b)&&sameName(a,b)&&quantity(a)===quantity(b),
        (a,b)=>sameId(a,b)&&sameName(a,b), sameId,
        (a,b)=>compatible(a,b)&&sameName(a,b)&&quantity(a)===quantity(b),
        (a,b)=>compatible(a,b)&&sameName(a,b)
      ];
      for(const match of passes)right.forEach((b,j)=>{
        if(matches[j]>=0)return;
        for(const i of available)if(match(left[i],b,i,j)){
          matches[j]=i;available.delete(i);break;
        }
      });
      return {matches,available};
    }
    function recipeChanges(before,after){
      const changes=[];
      function add(title,left,right,kind='text'){
        if(left===right||(!left&&!right))return;
        changes.push({title,left,right,kind,action:!left?'Added':!right?'Removed':'Modified'});
      }
      function reference(title,a,b){
        // A single expanded catalogue record and its exact id represent
        // the same reference. Never infer identity from a label alone.
        const compact=(full,id)=>typeof id==='string'&&id&&Array.isArray(full)&&full.length===1&&full[0].id===id;
        if(compact(a,b)||compact(b,a))return;
        if(Array.isArray(a)||Array.isArray(b)){
          const expand=v=>Array.isArray(v)?v.map(({id,name,description,imageUrl,tags})=>
            ({id,name,description,imageUrl,tags})):v?[{id:v,name:v}]:[];
          ingredients(expand(a),expand(b),title+' · ');
        }else add(title,a,b);
      }
      function fields(a,b,prefix,skip){
        for(const key of new Set([...Object.keys(a),...Object.keys(b)])){
          if(skip.includes(key)||comparable(a[key])===comparable(b[key]))continue;
          const title=prefix+fieldName(key);
          if(key==='imageUrl')add(prefix+'Photograph',a[key],b[key],'photo');
          else if(['styleIngredientId','baseIngredientId'].includes(key))reference(title.replace(/ Id$/,''),a[key],b[key]);
          else if(key==='instructions'){
            const lines=v=>Array.isArray(v)?v.join('\n'):v;
            add(title,lines(a[key]),lines(b[key]),'prose');
          }else add(key==='video'?'Video link':title,readable(a[key]),readable(b[key]),
            ['description','note','garnish'].includes(key)?'prose':'text');
        }
      }
      function ingredients(left,right,prefix){
        const {matches,available}=matchIngredients(left,right);
        function compare(a,b){
          const ingredient=b||a;
          const title=prefix+(ingredient.name||ingredient.id||'Ingredient');
          const path=title+' · ';
          if(!a||!b)add(title,a&&(quantity(a)||'Present'),b&&(quantity(b)||'Present'));
          else{
            add(path+'Quantity',quantity(a),quantity(b));
            if(quantity(a)===quantity(b)&&a.unit!==b.unit)add(path+'Unit',a.unit,b.unit);
            if(a.unitId!==b.unitId)add(path+'Unit ID',a.unitId,b.unitId);
          }
          const skip=['amount','unit','unitName','unitId','substitutes'];
          if(!a||!b)skip.push('name','id');
          fields(a||{},b||{},path,skip);
          ingredients(a?.substitutes||[],b?.substitutes||[],path+'Substitute · ');
        }
        right.forEach((b,j)=>compare(left[matches[j]],b));
        for(const i of available)compare(left[i],null);
        const paired=matches.filter(i=>i>=0);
        if(paired.some((i,j)=>j&&i<paired[j-1])){
          const order=indices=>indices.map(i=>ingredientTitle(left[i])+' (#'+(i+1)+')').join(' → ');
          add(prefix+'Ingredient order',order([...paired].sort((a,b)=>a-b)),order(paired));
        }
      }
      fields(before,after,'',['ingredients']);
      ingredients(before.ingredients||[],after.ingredients||[],'');
      return changes;
    }
    function highlight(value,other){
      // Keep common context visible without a quadratic diff on long recipes.
      const words=value.split(/(\s+)/),peer=other.split(/(\s+)/);
      let start=0,end=0;
      const limit=Math.min(words.length,peer.length);
      while(start<limit&&words[start]===peer[start])start++;
      while(start+end<limit&&words.at(-1-end)===peer.at(-1-end))end++;
      return node('span',{},[document.createTextNode(words.slice(0,start).join('')),
        node('mark',{text:words.slice(start,words.length-end).join('')}),
        document.createTextNode(words.slice(words.length-end).join(''))]);
    }
    function changePanel(item){
      const changes=recipeChanges(item.publishedRecipe.recipe,item.recipe);
      const panel=node('section',{class:'comparison'},[
        node('h2',{text:'Recipe update · '+changes.length+(changes.length===1?' change':' changes')})]);
      for(const {title,left,right,kind,action} of changes){
        const values=node('div',{class:'change-values'});
        for(const published of [true,false]){
          const name=published?'Published':'Submitted',value=published?left:right;
          const cell=node('div',{class:'change-value'},[node('b',{text:name})]);
          if(kind==='photo'){
            cell.append(value?imageBox({imageUrl:value,name:name+' · '+title},'preview',published?null:item.aiModeration)
              :node('div',{class:'preview',text:published?'No photograph':'Photograph removed'}));
          }else if(kind==='prose'&&left&&right)cell.append(highlight(value,published?right:left));
          else cell.append(document.createTextNode(value||(published?'—':'Removed')));
          values.append(cell);
        }
        panel.append(node('section',{class:'change '+action},[
          node('h3',{},[node('span',{text:action}),document.createTextNode(title)]),values]));
      }
      return panel;
    }
    function enlarge(trigger){
      const group=trigger.closest('.change-values')||trigger.parentElement;
      const buttons=[...group.querySelectorAll('.zoom')];
      const viewer=node('dialog',{class:'lightbox','aria-label':'Enlarged photograph'});
      const caption=node('strong',{'aria-live':'polite'});
      const stage=node('div',{class:'stage'});
      const close=node('button',{class:'close',text:'×','aria-label':'Close photograph',onclick:()=>viewer.close()});
      let index=buttons.indexOf(trigger);
      function restore(){if(stage.firstChild)buttons[index].prepend(stage.firstChild);}
      function move(step){
        restore();
        index=(index+step+buttons.length)%buttons.length;
        const image=buttons[index].querySelector('img');
        caption.textContent=image.alt;
        stage.append(image);
      }
      viewer.append(node('div',{class:'dialog-head'},[caption,close]),stage);
      if(buttons.length>1)viewer.append(node('div',{class:'tools'},[
        node('button',{text:'← Previous',onclick:()=>move(-1)}),node('button',{text:'Next →',onclick:()=>move(1)})]));
      viewer.onkeydown=e=>{
        if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();move(e.key==='ArrowLeft'?-1:1);}
      };
      viewer.onclose=()=>{restore();viewer.remove();if(trigger.isConnected)trigger.focus();};
      document.body.append(viewer);move(0);viewer.showModal();close.focus();
    }
  `;
}
