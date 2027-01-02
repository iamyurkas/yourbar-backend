"""Offline comparison checks. Optional first argument is a screenshot directory."""
import json
import shutil
import subprocess
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

source = json.loads(subprocess.check_output(['node','--input-type=module','-e',"""
import {adminPageResponse} from './dist/admin.js';
const r=adminPageResponse();
console.log(JSON.stringify({body:await r.text(),headers:Object.fromEntries(r.headers)}));
"""]))
origin='https://staging-api.yourbar.app'
endpoint=origin+'/api/admin/community/submissions'
old,new,broken=[origin+'/images/'+ch*64+'.png' for ch in 'abc']
asset=Path('assets/images/cocktails.svg').read_text()
gin=dict(id='gin',name='London dry gin',amount=45,unit='ml')
lime=dict(name='Fresh lime juice',amount=20,unit='ml')
syrup=dict(name='Simple syrup',amount=15,unit='ml')
base=dict(name='Garden Gimlet',description='A bright gin sour with fresh lime and basil.',
          ingredients=[gin,lime,syrup],imageUrl=old,instructions=['Shake with ice.', 'Strain into a chilled coupe.'],
          methodName='Shaken',glasswareName='Coupe',servings=1)
quantities=[dict(gin,amount=60),dict(lime,amount=25),dict(name='Basil syrup',amount=15,unit='ml')]
ai=dict(status='clear',attemptStatus='clear',textStatus='clear',imageStatus='clear',imagesChecked=1,
        imagesExpected=1,flagged=False,currentFlagged=False,categories=[],historicalFindings=[],
        reviewReasons=[],retryAction='none',canRetry=False,hasVideo=False,attempt=1,
        provider='openai',model='omni-moderation-latest',completedAt='2026-04-10T13:34:00Z',
        checks=[dict(item='text',verdict=dict(scores={'violence':0.001,'harassment':0.002}))])
flag=dict(ai,flagged=True,currentFlagged=True,imageStatus='flagged',categories=['violence'],
          status='incomplete',reviewReasons=['current_safety_finding','historical_safety_finding'],
          historicalFindings=[dict(item='text',category='harassment',attempt=1)],attempt=2)
row=dict(id='sample',status='pending',googleLogin='alex@example.com',createdAt='2026-04-10T13:33:00Z',
         recipeChecksum='4f2a'*16,reviewVersion='sample-version',submissionType='update',aiModeration=ai,
         publishedRecipe=dict(id='recipe_garden',status='published',recipe=base,recipeChecksum='8b9c'*16))
errors,requests=[],[]

def intercept(route):
    url=route.request.url
    if url==origin+'/admin':
        return route.fulfill(**source)
    if url.startswith(endpoint+'?'):
        counts=dict(all=1,clear=1,approved=7,rejected=0,flagged=0,incomplete=0,pending=0,video=0,error=0,processing=0)
        return route.fulfill(json=dict(items=[dict(row,recipe=dict(base,imageUrl=None))],counts=counts))
    if url==endpoint+'/sample' and route.request.method=='GET':
        return route.fulfill(json=item)
    if url in [old,new,broken]:
        requests.append(url)
        if url==broken:
            return route.fulfill(status=404)
        color,bg=('#546341','#ece4c9') if url==old else ('#19543e','#d7eee0')
        art=asset.replace('<svg ',f'<svg x="60" y="38" width="180" height="164" fill="{color}" ')
        return route.fulfill(content_type='image/svg+xml',body=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 240"><rect width="300" height="240" fill="{bg}"/>{art}</svg>')
    errors.append(url)
    route.abort()

def review(recipe,**overrides):
    global item
    item=dict(row,recipe=recipe,**overrides)
    if page.locator('#review-dialog').is_visible():
        page.click('#dialog-close')
    requests.clear()
    page.get_by_text('Review recipe',exact=True).click()
    page.wait_for_selector('.actions')
    assert page.locator('.detail').evaluate('e=>e.scrollWidth<=e.clientWidth')
    assert page.locator('.actions').bounding_box()['y']<height
    assert not page.locator('.quick').count()

def shot(name):
    if len(sys.argv)>1:
        page.screenshot(path=str(Path(sys.argv[1])/f'{width}-{name}.png'))

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=shutil.which('chromium'))
    for width,height in [(1440,960),(390,844)]:
        page=browser.new_page(viewport=dict(width=width,height=height))
        page.set_default_timeout(6000)
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.route('**/*',intercept)
        page.goto(origin+'/admin')
        review(dict(base,imageUrl=new))
        assert '1 change' in page.inner_text('.comparison')
        assert 'https:' not in page.inner_text('.comparison')
        assert not page.locator('.hero').count()
        page.wait_for_selector('.preview img')
        assert old not in requests
        page.click('.preview .reveal')
        page.locator('.preview img').first.wait_for()
        assert all(page.locator('.preview').nth(n).bounding_box()['height']>100 for n in range(2))
        shot('photo')
        page.locator('.preview .zoom').first.click()
        page.keyboard.press('ArrowRight')
        assert page.get_attribute('.stage img','src')==new
        shot('enlarged')
        page.keyboard.press('Escape')
        assert page.locator('.preview .zoom').first.evaluate('e=>e===document.activeElement')
        assert page.locator('#review-dialog').is_visible()
        page.click('.technical>summary')
        page.click('.technical details summary')
        page.locator('.technical').evaluate("e=>e.scrollIntoView({block:'start'})")
        shot('technical')
        review(dict(base,imageUrl=new),submissionType='create',publishedRecipe=None)
        assert page.inner_text('.actions .approve')=='Approve'
        shot('new')
        review(dict(base,ingredients=quantities))
        assert page.locator('.change').count()==4
        shot('ingredients')
        review(dict(base,ingredients=quantities,description='A bright gin sour with fresh lemon and mint.',
                    instructions=['Shake with crushed ice.', 'Strain into a chilled coupe.']))
        assert page.locator('mark').count()==4
        shot('multiple')
        y=page.locator('.actions').bounding_box()['y']
        page.click('.full summary')
        page.wait_for_selector('.full-recipe')
        page.locator('.detail').evaluate('e=>e.scrollTop=e.scrollHeight')
        assert abs(page.locator('.actions').bounding_box()['y']-y)<2
        assert not page.locator('.delete-published').is_visible()
        page.click('.danger-menu summary')
        confirmations=[]
        page.once('dialog',lambda d:(confirmations.append(d.message),d.dismiss()))
        page.click('.delete-published')
        assert base['name'] in confirmations[0] and 'public feed' in confirmations[0]
        page.click('.reject')
        assert 'keep published recipe' in page.inner_text('.confirm-reject')
        review(dict(base,imageUrl=new),aiModeration=flag)
        assert page.locator('.preview .reveal').count()==2 and not requests
        assert not page.locator('.preview img').count()
        shot('flagged')
        page.click('.dialog-head .flagged')
        assert page.locator('#assessment').evaluate('e=>document.activeElement===e')
        assert not requests
        review(dict(base,imageUrl=new),aiModeration=dict(ai,imageStatus='pending',imagesChecked=0))
        assert page.locator('.preview .reveal').count()==2 and not requests
        review(dict(base,imageUrl=broken))
        page.get_by_text('Photograph unavailable').wait_for()
        review(dict(base,imageUrl=None))
        assert 'Photograph removed' in page.inner_text('.comparison')
        review(dict(base,imageUrl=new),publishedRecipe=dict(row['publishedRecipe'],recipe=dict(base,imageUrl=None)))
        assert 'No photograph' in page.inner_text('.comparison')
        review(dict(base,ingredients=[dict(gin,imageUrl=new),lime,syrup],description='<script>alert(1)</script>',
                    video='https://example.com/<img onerror=alert(1)>'))
        assert page.locator('.comparison img').count()==1
        assert '<script>' in page.inner_text('.comparison') and not page.locator('.comparison script').count()
        assert 'Video link' in page.inner_text('.comparison')
        assert not errors,errors
        page.close()
        print(width,'passed')
    browser.close()
