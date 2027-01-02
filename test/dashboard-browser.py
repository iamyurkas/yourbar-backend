"""Optional offline browser smoke test. Run from the project root after npm run build."""
import json
import subprocess
import shutil
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

page_source = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', """
import {adminPageResponse} from './dist/admin.js';
const response=adminPageResponse();
console.log(JSON.stringify({body:await response.text(),headers:Object.fromEntries(response.headers)}));
"""]))
origin = 'https://staging-api.yourbar.app'
endpoint = origin + '/api/admin/community/submissions'
photo = origin + '/images/' + 'a'*64 + '.png'
items = []
for i, (name, status) in enumerate(zip(
        ['Orchard Sour', 'Clover Club', 'Garden Fizz', 'Ginger Collins', 'Mint Cooler', 'Amber Spritz'],
        ['clear', 'error', 'incomplete', 'pending', 'processing', 'clear'])):
    ai = dict(status=status, attemptStatus=status, textStatus='flagged' if i == 1 else status,
              flagged=i == 1, currentFlagged=i == 1, historicalFindings=[], categories=['violence'] if i == 1 else [],
              imageStatus='clear' if i == 2 else status, imagesChecked=int(i in [0,2,5]), imagesExpected=1,
              hasVideo=i == 2, videoPlatform='youtube', videoKind='video', videoUrl='https://youtu.be/abcdefghijk',
              approvalVersion='1:fixture' if status == 'clear' else None, canRetry=i == 3,
              retryAction='retry' if i == 3 else 'none', checks=[], reviewReasons=[])
    items.append(dict(id=str(i), reviewVersion='original', recipeChecksum='sample', status='pending', aiModeration=ai,
                      googleLogin=['alex','jordan','morgan','chris','jules','taylor'][i]+'@example.com',
                      submissionType='update' if i == 5 else 'create', createdAt='2026-01-10T10:00:00Z',
                      recipe=dict(name=name, description='<img src=x onerror=alert(1)>', instructions=['Shake'],
                                  methodName='Shaken', imageUrl=photo if i != 4 else 'https://invalid.example/x',
                                  ingredients=[dict(name=n) for n in ['Ice','Lime','Syrup']])))
counts=dict(all=6, clear=2, error=1, flagged=1, pending=1, processing=1, incomplete=1, video=1, approved=12, rejected=3)
posts, decisions, errors = [], [], []

def handle(route):
    url = route.request.url
    if url == origin+'/admin':
        return route.fulfill(**page_source)
    if url == photo:
        return route.fulfill(content_type='image/svg+xml', body="""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 112">
        <rect width="300" height="112" fill="#d7e7dc"/><circle cx="150" cy="56" r="50" fill="#bcd6c5"/>
        <path d="M112 28h76l-38 40v24m-17 0h34" fill="#fff" stroke="#40664c" stroke-width="3"/>
        <path d="M124 38h52l-26 27" fill="#e99b60"/><circle cx="179" cy="29" r="12" fill="#e7ec94" stroke="#729053" stroke-width="3"/></svg>""")
    if url.startswith(endpoint+'?'):
        return route.fulfill(json=dict(items=items, counts=counts))
    if url == endpoint+'/3/ai-moderation/retry' and route.request.method == 'POST':
        posts.append(url)
        return route.fulfill(status=202,json={'scheduled':True})
    if url.startswith(endpoint+'/') and url.split('/')[-1].isdigit():
        if route.request.method == 'PATCH':
            decisions.append(route.request.post_data_json)
            return route.fulfill(status=409, json={'error':{'message':'Changed'}})
        if posts:
            version = 'changed' if decisions else 'screened'
            flagged = dict(items[1]['aiModeration'], imageStatus='flagged')
            return route.fulfill(json=dict(items[3], aiModeration=flagged, reviewVersion=version))
        return route.fulfill(json=items[int(url.split('/')[-1])])
    errors.append(url)
    route.abort()

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which('chromium'))
    for width, height in [(1440,960),(390,844)]:
        posts.clear()
        decisions.clear()
        page = browser.new_page(viewport=dict(width=width,height=height))
        page.set_default_timeout(6000)
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.route('**/*',handle)
        page.goto(origin+'/admin')
        page.wait_for_selector('.card')
        cards = page.locator('.card')
        assert cards.count()==6 and page.locator('.quick').count()==1
        assert 'Flagged' in cards.nth(1).inner_text() and 'YouTube' in cards.nth(2).inner_text()
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        if len(sys.argv)>1:
            page.screenshot(path=str(Path(sys.argv[1])/f'queue-{width}.png'),full_page=True)
        page.click('#select')
        assert page.inner_text('#selected')=='1 selected'
        assert not cards.nth(1).locator('img').count()
        cards.nth(1).locator('.reveal').click()
        assert cards.nth(1).locator('img').count()==1
        cards.nth(1).get_by_text('Review recipe').click()
        assert page.locator('#assessment button').is_disabled()
        assert page.locator('.description').first.inner_text().startswith('<img')
        assert not page.locator('.description img').count()
        page.click('#dialog-close')
        cards.nth(3).get_by_text('Review recipe').click()
        assert not posts
        page.fill('#moderator-notes','Keep this draft')
        page.click('.hero .reveal')
        assert page.locator('.hero img').count()==1
        page.click('#assessment button')
        assert page.locator('.actions .approve').is_disabled()
        assert page.locator('#assessment button').is_disabled()
        page.wait_for_selector('#assessment .flagged')
        assert page.locator('.hero .reveal').is_visible()
        assert not page.locator('.hero img').count()
        assert page.input_value('#moderator-notes')=='Keep this draft'
        page.once('dialog',lambda dialog:dialog.accept())
        page.click('.actions .approve')
        page.get_by_text('Review changed.',exact=False).wait_for()
        assert page.input_value('#moderator-notes')=='Keep this draft'
        assert len(decisions)==1
        assert decisions[0]['reviewVersion']==decisions[0]['acknowledgedReviewVersion']=='screened'
        page.once('dialog',lambda dialog:dialog.dismiss())
        page.click('.actions .approve')
        assert len(decisions)==1
        page.once('dialog',lambda dialog:dialog.accept())
        page.click('.actions .approve')
        page.wait_for_selector('.actions .approve:enabled')
        assert decisions[1]['reviewVersion']==decisions[1]['acknowledgedReviewVersion']=='changed'
        assert len(posts)==1 and not errors,errors
        page.close()
    browser.close()
