// Prefix sums are stored only for non-default sizes, including hidden rows and columns.
export function sheetAxis(count, unit, sizes) {
  const entries=[...sizes].filter(([index,size])=>index>=0 && index<count && size!==unit).sort((a,b)=>a[0]-b[0]);
  let total=0;
  const offsets=entries.map(([index,size])=>[index,total+=size-unit]);
  function start(index) {
    let lo=0, hi=offsets.length;
    while(lo<hi){
      const mid=(lo+hi)>>>1;
      if(offsets[mid][0]<index)lo=mid+1;else hi=mid;
    }
    return index*unit+(lo?offsets[lo-1][1]:0);
  }
  function at(pixel) {
    let lo=0, hi=count;
    while(lo<hi){
      const mid=(lo+hi)>>>1;
      if(start(mid+1)<=pixel)lo=mid+1;else hi=mid;
    }
    return lo;
  }
  return {start, at, size:index=>sizes.get(index)??unit};
}

export function spreadsheetCellMeasure() {
  const context=document.createElement('canvas').getContext('2d');
  function setFont(style) {
    const size=style.fontSize?style.fontSize*4/3:13;
    context.font=(style.italic?'italic ':'')+(style.bold?'bold ':'')+size+'px '+(style.fontName||'"Segoe UI", "Microsoft YaHei", sans-serif');
    return size;
  }
  return {
    width(text,style) {
      setFont(style);
      return Math.ceil(String(text).split(/\r?\n/).reduce((max,line)=>Math.max(max,context.measureText(line).width),0))+16;
    },
    height(text,style,width) {
      const size=setFont(style);
      const lines=String(text).split(/\r?\n/).reduce((sum,line)=>sum+
        (style.wrap ? Math.max(1,Math.ceil(context.measureText(line).width/Math.max(1,width-16))) : 1),0);
      const lineHeight=style.wrap ? Math.ceil(size*1.38) : Math.max(27,Math.ceil(size*1.38));
      return Math.min(546,Math.max(28,lines*lineHeight+(style.wrap?8:1)));
    }
  };
}

