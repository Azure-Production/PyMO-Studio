'use strict';

// Read plain PSB v2–4 object tables (KiriKiri/FreeMote SCN). No TJS is evaluated.
// Only indexed strings and values are needed. Referenced binary chunks remain opaque.
function parsePsb(bytes) {
  const check = (ok, why='索引或数据越界') => { if (!ok) throw Error('PSB：'+why); };
  check(bytes.length>=40 && bytes.toString('latin1',0,4)==='PSB\0','不是标准 PSB 场景');
  const version=bytes.readUInt16LE(4);
  check(bytes.readUInt16LE(6)===0,'不支持受保护的场景');
  check(version>=2 && version<=4,'不支持的版本 '+version);
  const table=bytes.readUInt32LE(12), strings=bytes.readUInt32LE(16), text=bytes.readUInt32LE(20);
  const textEnd=bytes.readUInt32LE(24), root=bytes.readUInt32LE(36);
  check(table>=40 && table<root && root<strings && strings<text && text<=textEnd && textEnd<=bytes.length);
  let budget=1000000, textBudget=16*1024*1024;
  function number(at,n,limit=bytes.length){
    check(n>=1 && n<=4 && at>=0 && at<=limit-n);
    return bytes.readUIntLE(at,n);
  }
  function array(at,limit) {
    const width=bytes[at++]-12;
    const n=number(at,width,limit); at+=width;
    const step=bytes[at++]-12;
    check((budget-=n)>=0 && step>=1 && step<=4 && at+n*step<=limit,'数组无效或过大');
    return {n,end:at+n*step,get(i){check(i>=0 && i<n);return bytes.readUIntLE(at+i*step,step);}};
  }
  const bases=array(table,root), parents=array(bases.end,root), names=array(parents.end,root);
  const offsets=array(strings,text), nameCache=new Map(), stringCache=new Map();
  const decoder=new TextDecoder('utf-8',{fatal:true});
  function name(i){
    if(nameCache.has(i))return nameCache.get(i);
    const chars=[];
    for(let node=parents.get(names.get(i));node;){
      const prev=parents.get(node), b=node-bases.get(prev);
      check(b>=0 && b<=255 && chars.length<1024 && --budget>=0,'键名索引无效');
      chars.push(b);node=prev;
    }
    const key=decoder.decode(Uint8Array.from(chars.reverse()));
    nameCache.set(i,key);
    return key;
  }
  function string(i){
    if(stringCache.has(i))return stringCache.get(i);
    const begin=text+offsets.get(i);
    check(begin<textEnd);
    const len=bytes.subarray(begin,Math.min(textEnd,begin+1048577)).indexOf(0);
    check(len>=0 && (textBudget-=len)>=0,'字符串无效或过大');
    const s=decoder.decode(bytes.subarray(begin,begin+len));
    stringCache.set(i,s);
    return s;
  }
  function value(at,depth=0){
    check(at>=root && at<strings && depth<64 && --budget>=0,'对象过大或嵌套过深');
    const code=bytes[at++];
    if(code<=1)return null;
    if(code<=3)return code===3;
    if(code===4 || code===29)return 0;
    if(code<=12){
      const len=code-4;
      check(at+len<=strings);
      return len<=6?bytes.readIntLE(at,len):Number(BigInt.asIntN(len*8,BigInt(bytes.readUIntLE(at,4))+(BigInt(bytes.readUIntLE(at+4,len-4))<<32n)));
    }
    if(code>=21 && code<=24)return string(number(at,code-20,strings));
    if(code>=25 && code<=28)return {chunk:number(at,code-24,strings)};
    if(code===30 || code===31){check(at+(code===30?4:8)<=strings);return code===30?bytes.readFloatLE(at):bytes.readDoubleLE(at);}
    if(code===32 || code===33){
      const keys=code===33?array(at,strings):null, refs=array(keys?keys.end:at,strings);
      check(!keys || keys.n===refs.n,'对象键值数量不匹配');
      const out=keys?Object.create(null):[];
      for(let i=0;i<refs.n;++i)out[keys?name(keys.get(i)):i]=value(refs.end+refs.get(i),depth+1);
      return out;
    }
    throw Error('PSB：未知数据类型 '+code);
  }
  return value(root);
}
module.exports={parsePsb};
