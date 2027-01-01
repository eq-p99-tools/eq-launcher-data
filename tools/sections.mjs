// Offline authoring only. Never writes stable/ or uses a signing key.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const types = new Map(Object.entries({
  content:'required', server_layer:'required', graphics_replacement:'required',
  map_part:'map', map_pack:'map', ui_skin:'skin', cursor:'skin',
  graphics_pack:'skin', texture_addon:'skin'
}));
const sources = new Map([['titanium','local'], ['ma','ma-client'],
  ['proxy','resources/proxy'], ['ninjalooter','resources/ninjalooter']]);
const base = ['id','label','type','default','enabled','needs','when'];
const fields = [...base,'order','publisher','requires','overrides','map_for','for',
  'package','server','version','ui_files','stock'];
const idOK = id => typeof id === 'string' && /^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,99}$/.test(id);
const withoutKind = ({kind,...file}) => file;
const supported = c => types.has(c.type) && !c.needs?.length && c.enabled !== false;
const fileKind = (c,path) => c.type === 'server_layer' && c.ui_files?.includes(path)
  ? 'skin' : types.get(c.type);

// One-time import of the published generation. No prefix inference in the reader.
export function migrate(v1, catalog) {
  const doc = structuredClone(v1);
  const {version,...pkg} = doc.p99;
  delete doc.p99;
  doc.schema = 2;
  for (const c of doc.components) {
    const files = doc.files.filter(f => f.component === c.id);
    const path = files[0]?.path ?? '';
    if (c.id === 'p99-v'+version) Object.assign(c, {type:'server_layer',server:'p99',
      version,package:pkg,ui_files:files.filter(f=>f.kind==='skin').map(f=>f.path)});
    else if (c.graphics && c.id.startsWith('legacy-')) Object.assign(c,
      {type:'graphics_replacement',for:c.id.slice(7)});
    else if (c.graphics) c.type = c.overlay ? 'texture_addon' : 'graphics_pack';
    else if (c.map_for) c.type = 'map_part';
    else if (path.startsWith('cursors/')) c.type = 'cursor';
    else if (files[0]?.kind === 'map') {
      c.type = 'map_pack';
      if (!path.startsWith('maps/packs/')) Object.assign(c,{stock:true,when:[
        {client:'titanium',hidden:true},{client:'ma',maps_protected:true,hidden:true}]});
    } else c.type = files[0]?.kind === 'skin' ? 'ui_skin' : 'content';
    delete c.graphics;
    delete c.overlay;
  }
  doc.files = doc.files.map(withoutKind);
  doc.items = [...sources].map(([id,source],i)=>({id,source,type:i<2?'client':'tool',
    label:['Titanium Client','MA Client','P99 Login Proxy','NinjaLooter'][i]}));
  const options = doc.profiles[0].optional.map(id=>doc.components.find(c=>c.id===id))
    .sort((a,b)=>(a.order??Infinity)-(b.order??Infinity));
  const row = (id,label,roles,props={}) => ({id,label,choice:'many',
    entries:options.filter(c=>roles.includes(c.type)).map(c=>c.id),...props});
  doc.sections = [
    {id:'game',label:'Game client',page:'play',choice:'one',entries:['titanium','ma']},
    row('content','Content',['content','server_layer']),
    row('map-packs','Map packs',['map_pack'],{when:[{client:'titanium',choice:'one',stock:'Stock maps'}]}),
    row('skins','UI skins',['ui_skin']),
    row('graphics','Graphics packs',['graphics_pack'],{when:[
      ...doc.profiles.filter(p=>p.executable==='original').map(p=>({profile:p.id,
        choice:'one_or_none',hint:'Choose one or none'})),
      {client:'titanium',choice:'one',stock:'Original graphics'}]}),
    row('addons','Texture add-ons',['texture_addon']),
    row('cursor','Cursor',['cursor'],{choice:'one_or_none',view:'swatches',when:[{client:'none',hidden:true}]}),
    {id:'tools',page:'tools',label:'Tools',choice:'actions',entries:['proxy','ninjalooter']}
  ];
  return [doc,{schema:2,layers:catalog.layers.map(l=>({...l,files:l.files.map(withoutKind)}))}];
}

function checkFields(item, allowed) {
  for (const key of Object.keys(item)) assert(allowed.includes(key),'Unrecognized field '+key);
}
function checkRow(item) {
  assert(idOK(item.id));
  assert(item.enabled === undefined || typeof item.enabled === 'boolean');
  assert(item.label === undefined || (item.label.trim() && item.label.length<=100));
  assert(Array.isArray(item.needs??[]) && (item.needs??[]).every(idOK));
  assert((item.when??[]).length<=32);
  for (const rule of item.when??[]) {
    // Extend this allowlist with a required capability for every future restriction.
    checkFields(rule,['client','profile','maps_protected','hidden','choice','stock','hint']);
    if ('choice' in rule) assert(['one','one_or_none','many'].includes(rule.choice));
    if ('stock' in rule) assert(typeof rule.stock === 'string' && rule.stock.trim(), 'Missing stock label');
    for (const name of ['client','profile']) if (name in rule) assert(idOK(rule[name]));
    for (const name of ['maps_protected','hidden']) if (name in rule) assert.equal(typeof rule[name],'boolean');
  }
}
// Resolve the same ordered rules as the launcher. A later match can undo
// a previous choice, so checking for the mere presence of a rule is unsafe.
function checkChoices(row, items, profiles) {
  const roles = new Set(row.entries.map(id => items.get(id).type));
  const packs = roles.has('map_pack') || roles.has('graphics_pack');
  if (packs) {
    assert.equal(roles.size, 1, 'Map and graphics packs need separate sections');
    assert.equal(row.page ?? 'files', 'files');
  }
  // The play row always chooses a real client and has no stock radio.
  if (row.page === 'play') return;
  for (const profile of profiles) {
    for (const client of ['none', 'titanium', 'ma']) {
      for (const protectedMaps of client === 'ma' ? [false, true] : [false]) {
        let { choice, stock } = row;
        for (const rule of row.when ?? []) {
          if (rule.client !== undefined && rule.client !== client) continue;
          if (rule.profile !== undefined && rule.profile !== profile.id) continue;
          if (rule.maps_protected !== undefined && rule.maps_protected !== protectedMaps) continue;
          choice = rule.choice ?? choice;
          stock = rule.stock ?? stock;
        }
        if (packs && client === 'titanium')
          assert.equal(choice, 'one', 'Titanium needs a pack switch');
        if (choice === 'one')
          assert(typeof stock === 'string' && stock.trim(), 'Missing stock label');
      }
    }
  }
}
export function validate(doc,catalog) {
  assert(doc.schema===2 && catalog.schema===2);
  checkFields(doc,['schema','generation','revision','profiles','components','files','items','sections','compositions','needs']);
  const seen=new Set(), listed=new Set();
  const items = new Map([...doc.components,...doc.items].map(c=>[c.id,c]));
  const comps = new Map(doc.components.map(c=>[c.id,c]));
  for (const c of [...doc.components,...doc.items,...doc.sections]) {
    checkRow(c);
    assert(!seen.has(c.id.toLowerCase()),'Duplicate ID '+c.id);
    seen.add(c.id.toLowerCase());
  }
  for (const c of doc.items) {
    checkFields(c,[...base,'source']);
    assert(sources.has(c.id) && sources.get(c.id)===c.source);
    assert.equal(c.type,c.source.startsWith('resources/')?'tool':'client');
  }
  for (const s of doc.sections) {
    checkFields(s,['id','label','entries','choice','view','when','needs','page','hint','stock']);
    assert(['one','one_or_none','many','actions'].includes(s.choice));
    for (const id of s.entries) {
      assert(items.has(id) && !listed.has(id),'Unknown or repeated entry '+id);
      listed.add(id);
    }
    checkChoices(s,items,doc.profiles);
    if ([s,...s.when??[]].some(r=>r.choice?.startsWith('one')))
      assert(s.entries.filter(id=>items.get(id).default).length<=1);
  }
  assert(doc.components.filter(c=>c.type==='server_layer').length<=1);
  assert(doc.components.filter(c=>c.package).length<=1);
  for (const c of doc.components) {
    checkFields(c,fields);
    assert(idOK(c.type));
    if (c.package) {
      assert(c.type==='server_layer' && c.server==='p99');
      checkFields(c.package,['enabled','url','size','sha256','disable']);
    }
    if (c.type==='server_layer') {
      assert(c.server==='p99' && Number.isSafeInteger(c.version) && c.version>=62);
    }
    if (c.type==='graphics_replacement') assert(c.for);
    if (c.for) assert(c.type==='graphics_replacement' && comps.get(c.for)?.type==='graphics_pack');
    for (const id of [...c.requires??[],...c.overrides??[]]) assert(comps.has(id));
  }
  for (const p of doc.profiles) {
    for (const id of [...p.components,...p.optional??[]]) assert(comps.has(id));
    for (const id of p.optional??[]) assert(listed.has(comps.get(id).for??id),'Unlisted '+id);
  }
  for (const c of doc.items) assert(listed.has(c.id));
  const owners = new Map(doc.files.map(f=>[f.component+'|'+f.path,f]));
  assert.equal(owners.size,doc.files.length);
  for (const layer of catalog.layers) {
    checkFields(layer,['id','torrent','version','sha256','infohash','files']);
    assert.equal(new Set(layer.files.map(f=>f.component)).size,1, 'Mixed layer');
    for (const f of layer.files) assert.deepEqual(owners.get(f.component+'|'+f.path),f);
  }
  for (const f of [...doc.files,...catalog.layers.flatMap(l=>l.files)]) {
    checkFields(f,['component','path','size','sha256']);
    assert(comps.has(f.component) && /^[a-f0-9]{64}$/.test(f.sha256));
    assert(Number.isSafeInteger(f.size) && f.size>=0);
    assert(!f.path.split('/').some(p=>!p || p.startsWith('.') || /[:\\]/.test(p)));
    const c=comps.get(f.component);
    const root={map_pack:c.stock?'maps/':'maps/packs/'+c.id+'/', map_part:'maps/',
      cursor:'cursors/'+c.id+'/',ui_skin:'uifiles/',graphics_pack:'graphics/packs/'+c.id+'/',
      texture_addon:'graphics/packs/'+c.id+'/'}[c.type];
    if (root) assert(f.path.startsWith(root));
    if (c.type==='server_layer') assert.equal(c.ui_files.includes(f.path),f.path.startsWith('uifiles/'));
    if (c.type==='map_part'||c.stock) assert(/^maps\/[^/]+$/.test(f.path));
    if (c.type==='cursor') assert(/^cursors\/[^/]+\/[^/]+\.cur$/.test(f.path));
    if (['content','server_layer','graphics_replacement'].includes(c.type) && f.path.includes('/')) {
      assert(c.type!=='graphics_replacement');
      assert(['EnvEmitterEffects','Resources','SpellEffects','RenderEffects','sounds',
        ...(c.type==='server_layer'?['uifiles']:[])].includes(f.path.split('/')[0]));
    }
  }
}

export function exportV1(doc,catalog) {
  validate(doc,catalog);
  assert(!doc.needs?.length, 'Cannot project unknown mandatory capabilities');
  const keep=new Map(doc.components.filter(supported).map(c=>[c.id,c]));
  for (const row of doc.sections) if(row.needs?.length) for(const id of row.entries) keep.delete(id);
  let size;
  do {
    size=keep.size;
    for(const [id,c] of keep) {
      if ([...c.requires??[],...c.overrides??[],c.map_for,c.for].some(d=>d && !keep.has(d))
        || (c.for && id!=='legacy-'+c.for) || (c.server && id!=='p99-v'+c.version)) keep.delete(id);
    }
  } while (size!==keep.size);
  const file = f=>({...f,kind:fileKind(keep.get(f.component),f.path)});
  const components=[...keep.values()].map(c=>{
    const out=Object.fromEntries(Object.entries(c).filter(([k])=>['id','label','publisher','order',
      'default','requires','overrides','map_for'].includes(k)));
    if (['graphics_pack','graphics_replacement','texture_addon'].includes(c.type)) out.graphics=true;
    if(c.type==='texture_addon') out.overlay=true;
    return out;
  });
  const {generation,revision}=doc;
  const v1={schema:1,generation,revision,components,
    profiles:doc.profiles.filter(p=>p.components.every(id=>keep.has(id)))
      .map(p=>({...p,optional:(p.optional??[]).filter(id=>keep.has(id))})),
    compositions:doc.compositions.filter(c=>c.overlays.every(id=>keep.has(id))),
    files:doc.files.filter(f=>keep.has(f.component)).map(file)};
  const server=[...keep.values()].find(c=>c.package);
  if(server) v1.p99={...server.package,version:server.version};
  return [v1,{schema:1,layers:catalog.layers.filter(l=>l.files.every(f=>keep.has(f.component)))
    .map(l=>({...l,files:l.files.map(file)}))}];
}

// JSON.parse handles syntax but would silently discard a repeated key.
// Scan complete string tokens so braces and colons inside labels are harmless.
export function parseInput(text) {
  const value=JSON.parse(text);
  const keys=[];
  for (const [token] of text.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}]/g)) {
    if (token==='{') keys.push(new Set());
    else if (token==='}') keys.pop();
    else if (token.endsWith(':')) {
      const key=JSON.parse(token.slice(0,-1));
      assert(!keys.at(-1).has(key),'Duplicate JSON field '+key);
      keys.at(-1).add(key);
    }
  }
  return value;
}
const load = path => parseInput(readFileSync(path,'utf8'));
function stage(mode,input,output) {
  assert(['import','stage'].includes(mode));
  const dir=resolve(output);
  assert(!dir.startsWith(resolve('stable')));
  const pair=['manifest','catalog'].map(n=>load(join(input,n+'.json')));
  const v2=mode==='import'?migrate(...pair):pair;
  const v1=exportV1(...v2);
  mkdirSync(dir);
  for (const [doc,catalog] of [v1,v2]) {
    const path=join(dir,'v'+doc.schema);
    mkdirSync(path);
    for(const [name,obj] of Object.entries({manifest:doc,catalog}))
      writeFileSync(join(path,name+'.json'),JSON.stringify(obj)+'\n');
    for(const layer of catalog.layers) {
      assert(/^[\w.-]+\.torrent$/.test(layer.torrent));
      const bytes=readFileSync(join(input,layer.torrent));
      assert.equal(createHash('sha256').update(bytes).digest('hex'),layer.sha256);
      writeFileSync(join(path,layer.torrent),bytes);
    }
  }
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) stage(...process.argv.slice(2));
