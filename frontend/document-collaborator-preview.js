import {renderedImageSource} from './startup-cache.js?v=6';

export const hasMemberAccess = member => !!(member.is_owner || member.invited || member.inherited_role || member.inherited_can_delete);

export function invitedMembers(members) {
  return members.filter(hasMemberAccess).sort((a,b)=>Number(!!b.is_owner)-Number(!!a.is_owner));
}

// This cache belongs to one open file and contains display data only.
export function createCollaboratorPreview({path, request, owner, signal}) {
  let current = {preview:owner ? [owner] : [], count:null};
  let checkedAt = 0, generation = 0, pending;
  function store(preview, count) {
    current = {preview:preview.slice(0,2).map(({id,display_name,username,avatar_url})=>({
      id,display_name,username,avatar_url:renderedImageSource(avatar_url)
    })), count};
    checkedAt = Date.now();
    return current;
  }
  function update(members) {
    generation++;
    const invited = invitedMembers(members);
    return store(invited, invited.length);
  }
  function clearOnDenial(error) {
    if (![401,403,404].includes(Number(error?.status))) return false;
    generation++;
    current = {preview:[],count:null};
    checkedAt = 0;
    return true;
  }
  function read() {
    if (Date.now()-checkedAt < 15000) return Promise.resolve(current);
    if (pending) return pending;
    const start = generation;
    pending = Promise.resolve().then(()=>request(path+'?view=preview', {cache:'no-store',signal})).then(data=>{
      if (signal.aborted || generation !== start) return current;
      // Earlier servers return the directory for this URL.
      if (Array.isArray(data.members)) return update(data.members);
      if (!Array.isArray(data.preview)) throw new Error('无法读取协作者');
      return store(data.preview, data.count);
    }).catch(error=>{
      if (!signal.aborted && generation===start && clearOnDenial(error)) return current;
      throw error;
    }).finally(()=>{pending=null;});
    return pending;
  }
  return {get current(){return current;}, read, update, clearOnDenial, invalidate(){generation++;checkedAt=0;}};
}

