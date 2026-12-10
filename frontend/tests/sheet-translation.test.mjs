import assert from 'node:assert/strict';
import test from 'node:test';
import {sheetTranslationView} from '../document-sheet-translation.js';

test('sheet view translates unique visible strings, keeps formulas and source data, and restores the original',async t=>{
  let translations=0;
  const detector=globalThis.LanguageDetector,translator=globalThis.Translator;
  t.after(()=>{globalThis.LanguageDetector=detector;globalThis.Translator=translator;});
  globalThis.LanguageDetector={create:async()=>({detect:async()=>[{detectedLanguage:'zh'}],destroy(){}})};
  globalThis.Translator={availability:async()=>'available',create:async({targetLanguage})=>({
    async translate(text){assert.equal(targetLanguage,'en');assert.equal(text,'预算');translations++;return 'Budget';},destroy(){}
  })};
  const cells={A1:{t:'s',v:'预算'},B1:{t:'s',v:'预算'},C1:{t:'s',f:'A1',v:'预算'},D1:{t:'n',v:42}};
  const model={sheets:{visible:{cells},hidden:{hidden:true,cells:{A1:{t:'s',v:'不应翻译'}}}}};
  const original=structuredClone(model);
  const view=sheetTranslationView({getModel:()=>model,refresh(){},notify(){}});
  await view.apply('en');
  assert.equal(view.language(),'en');assert.equal(translations,1);
  assert.equal(view.display(cells.B1,'预算'),'Budget');
  assert.equal(view.display(cells.C1,'预算'),'预算');
  assert.equal(view.display(cells.D1,'42'),'42');
  assert.deepEqual(model,original);
  await view.apply('original');
  assert.equal(view.display(cells.A1,'预算'),'预算');assert.equal(view.language(),'');
  view.destroy();
});
