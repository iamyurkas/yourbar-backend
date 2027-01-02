import test from 'node:test';
import assert from 'node:assert/strict';
import { comparisonScript } from '../dist/admin-comparison.js';

const compare = new Function('comparable', comparisonScript() + '\nreturn recipeChanges;')(JSON.stringify);
const gin = { id:'gin', name:'Gin', amount:45, unit:'ml' };
const lime = { name:'Lime', amount:15, unit:'ml' };
const diff = (a,b) => compare({ingredients:a},{ingredients:b});

test('photo replacements, additions and removals stay media changes', () => {
  for (const [a,b,action] of [['old','new','Modified'],[undefined,'new','Added'],['old',undefined,'Removed']]) {
    const [change] = compare({imageUrl:a},{imageUrl:b});
    assert.equal(change.kind,'photo');
    assert.equal(change.action,action);
    assert.equal(diff([{...gin,imageUrl:a}],[{...gin,imageUrl:b}])[0].kind,'photo');
  }
});

test('quantity, repeated ingredients and ordering preserve one-to-one matches', () => {
  const extra = {...gin,amount:10};
  assert.deepEqual(diff([gin,extra],[{...gin,amount:30},extra]).map(c=>[c.left,c.right]),[['45 ml','30 ml']]);
  assert.deepEqual(diff([gin,extra],[lime,gin,extra]).map(c=>c.action),['Added']);
  assert.deepEqual(diff([gin,extra,lime],[gin,lime]).map(c=>c.action),['Removed']);
  assert.deepEqual(diff([gin,extra,lime],[extra,gin,lime]).map(c=>c.title),['Ingredient order']);
  assert.equal(diff([gin],[{...gin,unit:'oz'}])[0].right,'45 oz');
});

test('nested substitutes, preparation flags and descriptions remain readable', () => {
  const recipe = note => [{...gin,substitutes:[{...lime,substitutes:[{...gin,note}]}]}];
  assert.match(diff(recipe('first'),recipe('second'))[0].title,/Substitute.*Substitute.*Note/);
  const edits = diff([gin],[{...gin,name:'London gin',optional:true,process:'Chilled',description:'Dry',substitutes:[lime]}]);
  assert.deepEqual(edits.map(c=>c.right),['London gin','Yes','Chilled','Dry','15 ml']);
});

test('only an exact single expanded reference is equivalent to the compact catalogue id', () => {
  const full = [{...gin,baseIngredientId:[{id:'spirit',name:'Spirit',description:'Distilled'}]}];
  const compact = id => [{...gin,baseIngredientId:id}];
  assert.deepEqual(diff(full,compact('spirit')),[]);
  assert.deepEqual(diff(compact('spirit'),full),[]);
  assert.ok(diff(full,compact('different')).length);
  assert.ok(diff(full,[gin]).length);
  assert.ok(diff([{...gin,description:'Private blend'}],[gin]).length);
});

test('prose, video and localized fields use readable values',()=>{
  const edits=compare({instructions:['Shake'],video:'old'},{instructions:['Stir'],video:'new',tags:[{id:'summer',name:'Summer'}]});
  assert.equal(edits[0].kind,'prose');
  assert.equal(edits[1].title,'Video link');
  assert.match(edits[2].right,/Summer/);
  assert.doesNotMatch(edits[2].right,/[{}]/);
});
