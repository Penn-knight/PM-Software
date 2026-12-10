import {chartAnchor,chartData,chartRange,defaultChartAnchor,rangeText} from './document-sheet-chart-data.js?v=2';
import {position} from './document-sheet-address.js?v=1';

const palette = [
  'var(--accent-primary)', 'var(--success-base)', 'var(--warning-base)', 'var(--danger-base)',
  'color-mix(in oklch, var(--accent-primary), var(--success-base))',
  'color-mix(in oklch, var(--accent-primary), var(--danger-base))',
  'color-mix(in oklch, var(--success-base), var(--warning-base))',
  'color-mix(in oklch, var(--warning-base), var(--danger-base))',
  'var(--accent-text)', 'var(--success-strong)', 'var(--warning-strong)', 'var(--danger-strong)',
];
const ns='http://www.w3.org/2000/svg';
function element(tag,attrs={},text=''){
  const node=document.createElementNS(ns,tag);
  for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);
  if(text)node.textContent=text;return node;
}
function preview(figure,chart,data,interactive=true){
  const W=640,H=245,format=new Intl.NumberFormat('zh-CN',{maximumSignificantDigits:5});
  const values=data.series.flatMap(s=>s.points).filter(v=>v!=null);
  if(!values.length){figure.textContent='数据区域中没有可绘制的数值';return false;}
  const svg=element('svg',{viewBox:'0 0 '+W+' '+H,role:'img','aria-label':chart.title||'图表预览'});
  const fragment=document.createDocumentFragment();
  let inspectAt=null;

  if(chart.type==='pie'){
    const first=data.series[0];
    const slices=data.labels.map((label,i)=>({label,value:Math.max(0,Number(first?.points[i]||0))})).filter(item=>item.value>0);
    const total=slices.reduce((sum,item)=>sum+item.value,0);
    if(!total){figure.textContent='饼图需要至少一个大于 0 的数值';return false;}
    const cx=W/2,cy=H/2,radius=Math.min(W,H)*0.39;
    let angle=-Math.PI/2;
    slices.forEach((slice,idx)=>{
      const sweep=(slice.value/total)*Math.PI*2;
      const color=palette[idx%palette.length];
      if(slices.length===1){
        fragment.append(element('circle',{cx,cy,r:radius,fill:color}));
      }else{
        const x1=cx+Math.cos(angle)*radius,y1=cy+Math.sin(angle)*radius;
        const x2=cx+Math.cos(angle+sweep)*radius,y2=cy+Math.sin(angle+sweep)*radius;
        const large=sweep>Math.PI?1:0;
        const d=`M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${radius} ${radius} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
        fragment.append(element('path',{d,fill:color,stroke:'var(--bg-surface)','stroke-width':1.5}));
      }
      angle+=sweep;
    });
    svg.append(fragment);
    const legend=document.createElement('figcaption');
    slices.forEach((slice,idx)=>{
      const label=document.createElement('span'),swatch=document.createElement('i');
      swatch.style.background=palette[idx%palette.length];
      const pct=((slice.value/total)*100).toFixed(1)+'%';
      label.append(swatch,document.createTextNode(`${slice.label} (${pct})`));
      legend.append(label);
    });
    if(!interactive){figure.replaceChildren(svg,legend);return true;}
    const detail=document.createElement('output');let index=0;
    const inspect=i=>{
      index=Math.max(0,Math.min(slices.length-1,i));
      const s=slices[index];
      detail.textContent=`${s.label} · ${format.format(s.value)} (${((s.value/total)*100).toFixed(1)}%)`;
    };
    figure.tabIndex=0;
    figure.onkeydown=e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();inspect(index+(e.key==='ArrowRight'?1:-1));}};
    inspect(0);figure.replaceChildren(svg,legend,detail);return true;
  }

  if(chart.type==='bar'){
    const l=92,r=20,t=12,b=28,pw=W-l-r,ph=H-t-b;
    const minimum=Math.min(0,...values),maximum=Math.max(0,...values),span=maximum-minimum||1;
    const xVal=v=>l+((v-minimum)/span)*pw,step=ph/data.labels.length;
    const yMid=i=>t+(i+.5)*step;
    for(let i=0;i<=4;i++){
      const value=minimum+span*i/4,lineX=xVal(value);
      fragment.append(element('line',{x1:lineX,x2:lineX,y1:t,y2:H-b,class:'sheet-chart-gridline'}),
        element('text',{x:lineX,y:H-8,'text-anchor':'middle'},format.format(value)));
    }
    data.labels.forEach((name,i)=>{
      if(i%Math.max(1,Math.ceil(data.labels.length/8))===0){
        fragment.append(element('text',{x:l-6,y:yMid(i)+4,'text-anchor':'end'},name.length>10?name.slice(0,9)+'…':name));
      }
    });
    const count=data.series.length;
    for(const [index,series] of data.series.entries()){
      let path='';
      series.points.forEach((v,i)=>{
        if(v==null)return;
        const barH=step*.74/count,yy=t+step*i+step*.13+barH*index;
        const x0=xVal(0),x1=xVal(v);
        path+='M'+Math.min(x0,x1)+' '+yy+'h'+Math.abs(x1-x0)+'v'+barH+'h'+(-Math.abs(x1-x0))+'Z';
      });
      fragment.append(element('path',{d:path,fill:palette[index%palette.length]}));
    }
    inspectAt=(rect,e)=>Math.floor(((e.clientY-rect.top)*H/rect.height-t)/step);
  }else{
    const l=55,r=12,t=15,b=30,pw=W-l-r,ph=H-t-b;
    const minimum=Math.min(0,...values),maximum=Math.max(0,...values),span=maximum-minimum||1;
    const y=v=>t+(1-(v-minimum)/span)*ph,step=pw/data.labels.length;
    const x=i=>l+(i+.5)*step;
    for(let i=0;i<=4;i++){
      const value=minimum+span*i/4,lineY=y(value);
      fragment.append(element('line',{x1:l,x2:W-r,y1:lineY,y2:lineY,class:'sheet-chart-gridline'}),
        element('text',{x:l-5,y:lineY+4,'text-anchor':'end'},format.format(value)));
    }
    data.labels.forEach((name,i)=>{
      if(i%Math.max(1,Math.ceil(data.labels.length/7))===0)fragment.append(element('text',{x:x(i),y:H-8,'text-anchor':'middle'},name.length>9?name.slice(0,8)+'…':name));
    });
    const count=data.series.length;
    for(const [index,series] of data.series.entries()){
      const color=palette[index%palette.length];
      let path='',areaPath='',start=true,segStartX=null,lastX=null;
      const baseLine=y(0);
      series.points.forEach((v,i)=>{
        if(v==null){
          if(chart.type==='area'&&segStartX!=null&&lastX!=null){areaPath+='L'+lastX+' '+baseLine+'L'+segStartX+' '+baseLine+'Z';}
          start=true;segStartX=null;lastX=null;return;
        }
        if(chart.type==='column'){
          const width=step*.76/count,xx=l+step*i+step*.12+width*index;
          path+='M'+xx+' '+baseLine+'v'+(y(v)-baseLine)+'h'+width+'v'+(baseLine-y(v))+'Z';
        }else{
          const px=x(i),py=y(v);
          path+=(start?'M':'L')+px+' '+py;
          if(chart.type==='area'){
            if(start){segStartX=px;areaPath+='M'+px+' '+py;}
            else areaPath+='L'+px+' '+py;
            lastX=px;
          }
          start=false;
          if(data.labels.length<=50)fragment.append(element('circle',{cx:px,cy:py,r:2.2,fill:color}));
        }
      });
      if(chart.type==='area'&&segStartX!=null&&lastX!=null){
        areaPath+='L'+lastX+' '+baseLine+'L'+segStartX+' '+baseLine+'Z';
        fragment.append(element('path',{d:areaPath,fill:color,'fill-opacity':'0.18',stroke:'none'}));
      }
      fragment.append(element('path',{d:path,fill:chart.type==='column'?color:'none',stroke:chart.type==='column'?'none':color,'stroke-width':2}));
    }
    inspectAt=(rect,e)=>Math.floor(((e.clientX-rect.left)*W/rect.width-l)/step);
  }
  svg.append(fragment);
  const legend=document.createElement('figcaption');
  for(const [i,series] of data.series.entries()){
    const label=document.createElement('span'),swatch=document.createElement('i');
    swatch.style.background=palette[i%palette.length];label.append(swatch,document.createTextNode(series.name));legend.append(label);
  }
  if(!interactive){figure.replaceChildren(svg,legend);return true;}
  const detail=document.createElement('output');let index=0;
  function inspect(i){index=Math.max(0,Math.min(data.labels.length-1,i));detail.textContent=[data.labels[index],...data.series.map(s=>s.name+' '+(s.points[index]??'—'))].join(' · ');}
  figure.tabIndex=0;
  svg.onpointermove=e=>{
    const rect=svg.getBoundingClientRect();inspect(inspectAt(rect,e));
  };
  figure.onkeydown=e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();inspect(index+(e.key==='ArrowRight'?1:-1));}};
  inspect(0);figure.replaceChildren(svg,legend,detail);return true;
}

export function mountSheetCharts({editor,grid,plane,sheet,selection,readOnly,textAt,cellAt,change}){
  let dialog,renderedSheet,renderedWorkbook,lastRows,lastCols;
  const frames=new Map();

  function draw(workbook,dimensions,visibleRows,gutter,header){
    const current=sheet();
    if(current!==renderedSheet||workbook!==renderedWorkbook){
      for(const {node} of frames.values())node.remove();
      frames.clear();lastRows=null;
      for(const [i,chart] of (current.charts||[]).entries()){
        const range=chartRange(chart.range);
        if(!range)continue;
        const node=document.createElement('section'),titleButton=document.createElement('button'),figure=document.createElement('figure');
        node.className='sheet-grid-chart';node.dataset.chartId=chart.id;
        node.setAttribute('aria-label',chart.title);
        titleButton.type='button';titleButton.textContent=chart.title;
        titleButton.setAttribute('aria-label',(readOnly?'查看图表 ':'编辑图表 ')+chart.title);
        titleButton.onclick=()=>open(chart.id);
        node.ondblclick=()=>open(chart.id);
        node.onkeydown=event=>event.stopPropagation();
        preview(figure,chart,chartData(range,cellAt,textAt),false);
        node.append(titleButton,figure);plane.append(node);
        frames.set(chart.id,{node,anchor:chartAnchor(chart,range,i)});
      }
      renderedSheet=current;renderedWorkbook=workbook;
    }
    const {rows,cols}=dimensions;
    if(lastRows===rows&&lastCols===cols)return;
    lastRows=rows;lastCols=cols;
    function rowIndex(row){
      if(!visibleRows)return row;
      let lo=0,hi=visibleRows.length;
      while(lo<hi){const mid=lo+Math.floor((hi-lo)/2);if(visibleRows[mid]<row)lo=mid+1;else hi=mid;}
      return lo;
    }
    const x=point=>gutter+cols.start(point.column)+(point.x||0);
    const y=point=>header+rows.start(rowIndex(point.row))+(point.y||0);
    for(const {node,anchor} of frames.values()){
      const left=x(anchor),top=y(anchor);
      const width=anchor.to?Math.max(1,x(anchor.to)-left):anchor.width;
      const height=anchor.to?Math.max(1,y(anchor.to)-top):anchor.height;
      Object.assign(node.style,{left:left+'px',top:top+'px',width:width+'px',height:height+'px'});
    }
  }
  function reveal(id){
    const node=frames.get(id)?.node;
    if(!node)return;
    if(node.offsetLeft<grid.scrollLeft+48||node.offsetLeft+node.offsetWidth>grid.scrollLeft+grid.clientWidth)grid.scrollLeft=Math.max(0,node.offsetLeft-48);
    if(node.offsetTop<grid.scrollTop+28||node.offsetTop+node.offsetHeight>grid.scrollTop+grid.clientHeight)grid.scrollTop=Math.max(0,node.offsetTop-28);
  }
  function appendPrintCharts(doc){
    for(const {node} of frames.values()){
      const section=doc.createElement('section'),title=doc.createElement('h2');
      section.className='sheet-print-chart';title.textContent=node.getAttribute('aria-label');
      section.append(title,doc.importNode(node.querySelector('figure'),true));doc.body.append(section);
    }
  }
  function open(id){
    if(dialog?.open){dialog.focus();return;}
    const openedSheet=sheet();
    const doc=document.createElement('dialog');dialog=doc;doc.className='sheet-chart-dialog';doc.setAttribute('aria-label','工作表图表');
    doc.innerHTML='<header><strong>图表</strong><button type="button" aria-label="关闭图表">×</button></header><label>工作表图表<select data-chart-picker></select></label><form><div class="sheet-chart-fields"><label>标题<input aria-label="图表标题" maxlength="100" required></label><label>类型<select aria-label="图表类型"><option value="column">柱状图</option><option value="bar">条形图</option><option value="line">折线图</option><option value="area">面积图</option><option value="pie">饼图</option></select></label><label>数据区域<input aria-label="图表数据区域" placeholder="A1:C5" required></label></div><small>首列为分类，首行为系列名称（饼图取首个数值系列）。</small><figure aria-label="图表数据预览"></figure><footer><button type="button" data-delete>删除图表</button><button type="submit">保存图表</button></footer></form>';
    let revealOnClose;
    const picker=doc.querySelector('[data-chart-picker]'),form=doc.querySelector('form'),figure=doc.querySelector('figure');
    const [title,type,range]=doc.querySelectorAll('.sheet-chart-fields :is(input,select)');
    const remove=doc.querySelector('[data-delete]'),collection=()=>sheet().charts||[];
    const chosen=()=>collection().find(c=>c.id===picker.value);
    function populate(id){
      const list=collection();
      picker.replaceChildren(...list.map(c=>new Option(c.title,c.id)));
      if(!readOnly)picker.add(new Option('＋ 新建图表',''));
      picker.value=id||'';load();
    }
    function draft(){return {...chosen(),id:picker.value,type:type.value,title:title.value.trim(),range:range.value.trim().toUpperCase().replaceAll('$','')};}
    function plot(){
      const chart=draft(),rect=chartRange(chart.range);
      figure.onkeydown=null;figure.removeAttribute('tabindex');
      if(!rect){figure.textContent='请选择 2 至 13 列、2 至 1001 行的矩形区域，例如 A1:C5';return false;}
      return preview(figure,chart,chartData(rect,cellAt,textAt));
    }
    function load(){
      const chart=chosen(),sel=selection();
      form.hidden=readOnly&&!chart;
      if(form.hidden){picker.replaceChildren(new Option('暂无图表',''));return;}
      let rect=sel;
      if(!chart && (sel.bottom===sel.top||sel.right===sel.left)){
        let data=null;
        for(const [key,cell] of Object.entries(sheet().cells)){
          if(cell.v==null&&!cell.f)continue;
          const point=position(key);
          if(!point)continue;
          const {row,column}=point;
          if(!data)data={top:row,bottom:row,left:column,right:column};
          else{
            data.top=Math.min(data.top,row);data.bottom=Math.max(data.bottom,row);
            data.left=Math.min(data.left,column);data.right=Math.max(data.right,column);
          }
        }
        rect=data||{top:0,left:0,bottom:1,right:1};
      }
      title.value=chart?.title||'图表 '+(collection().length+1);type.value=chart?.type||'column';range.value=chart?.range||rangeText(rect);
      range.setCustomValidity('');remove.hidden=!chart;plot();
    }
    picker.onchange=load;
    form.oninput=()=>{range.setCustomValidity('');plot();};
    form.onsubmit=e=>{
      e.preventDefault();if(readOnly||sheet()!==openedSheet)return;
      if(!plot()){range.setCustomValidity('请检查数据区域，并至少包含一个数值');range.reportValidity();return;}
      const chart=draft();
      if(!chart.title){title.focus();return;}
      if(!chart.id){
        chart.id='chart-'+Array.from(crypto.getRandomValues(new Uint32Array(3)),n=>n.toString(36)).join('-');
        const rect=chartRange(chart.range);
        const anchors=[...frames.values()].map(frame=>frame.anchor);
        let index=0;
        do {chart.anchor=defaultChartAnchor(rect,index++);}
        while(index<=anchors.length&&anchors.some(item=>item.column===chart.anchor.column&&item.row===chart.anchor.row));
      }
      change(()=>{const list=sheet().charts||=[],idx=list.findIndex(c=>c.id===chart.id);
        if(idx<0)list.push(chart);else list[idx]=chart;
      });
      revealOnClose=chart.id;populate(chart.id);
    };
    remove.onclick=()=>{
      if(!chosen()||readOnly||sheet()!==openedSheet)return;
      change(()=>{sheet().charts=collection().filter(c=>c.id!==picker.value);});
      populate(collection()[0]?.id);
    };
    if(readOnly){title.readOnly=true;range.readOnly=true;type.disabled=true;form.querySelector('footer').hidden=true;}
    const sel=selection(),create=!readOnly&&sel.bottom>sel.top&&sel.right>sel.left;
    const target=typeof id==='string'&&collection().some(chart=>chart.id===id)?id:null;
    populate(target||(create?'':collection()[0]?.id));
    doc.querySelector('header button').onclick=()=>doc.close();
    doc.addEventListener('close',()=>{doc.remove();if(dialog===doc)dialog=null;if(sheet()===openedSheet&&revealOnClose)reveal(revealOnClose);},{once:true});
    editor.append(doc);doc.showModal();
  }
  return {open,draw,appendPrintCharts,close(){if(dialog?.open)dialog.close();}};
}
