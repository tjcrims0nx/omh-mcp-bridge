"""Open the actual file in an offline Chromium instance; no provider account used."""
import os
import shutil
import unittest
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

PAGE = (Path(__file__).resolve().parents[1] / 'connectors/public-app-directory/index.html').as_uri()

class PublicCatalog(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'))

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.pw.stop()

    def setUp(self):
        self.ctx = self.browser.new_context(offline=True, viewport={'width':375,'height':812})
        self.addCleanup(self.ctx.close)
        self.page = self.ctx.new_page()
        self.external = []
        self.errors = []
        self.page.on('request',lambda req: self.external.append(req.url) if req.url.startswith(('https:', 'http:')) else None)
        self.page.on('pageerror',lambda err:self.errors.append(str(err)))
        self.page.goto(PAGE)
        self.rows = self.page.locator('#entries article:visible')

    def tearDown(self):
        self.assertEqual(self.external, [])
        self.assertEqual(self.errors, [])

    def test_search_filter_and_restore(self):
        expect(self.rows).to_have_count(38)
        self.page.get_by_label('Search listings').fill('gOoGLe slides')
        expect(self.rows).to_have_count(1)
        expect(self.rows.first.get_by_role('heading')).to_have_text('Google Drive')
        self.page.get_by_label('Category',exact=True).select_option('Data')
        expect(self.page.locator('#empty')).to_be_visible()
        self.page.get_by_role('button',name='Clear filters').click()
        expect(self.rows).to_have_count(38)
        expect(self.page.locator('#q')).to_be_focused()
        self.page.get_by_label('OpenMind support').select_option('operator-preview')
        expect(self.rows).to_have_count(3)
        self.page.get_by_label('Category',exact=True).select_option('Engineering & IT')
        expect(self.rows.first.get_by_role('heading')).to_have_text('GitHub')
        expect(self.rows).to_have_count(1)
        expect(self.rows.first.get_by_role('link',name='OpenMind preview guide')).to_have_attribute('href','../github/README.md')

    def test_inert_search_and_literal_not_connected(self):
        self.page.locator('#q').fill('<script>alert(1)</script>')
        expect(self.rows).to_have_count(0)
        self.page.get_by_role('button',name='Clear filters').click()
        self.page.get_by_label('OpenMind support').select_option('reference-only')
        expect(self.rows).to_have_count(35)
        expect(self.page.locator('#entries article:visible').first).to_contain_text('Reference only · not connected here')
        self.assertEqual(self.rows.get_by_text('OpenMind preview guide').count(), 0)
        self.assertTrue(self.page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
        self.page.reload()
        expect(self.rows).to_have_count(38)

    def test_new_aliases_categories_and_unspecified_publishers(self):
        for alias, name in [('Photoshop','Adobe'),('Rovo','Atlassian'),('LeadConnector','HighLevel')]:
            self.page.get_by_label('Search listings').fill(alias)
            expect(self.rows).to_have_count(1)
            expect(self.rows.first.get_by_role('heading')).to_have_text(name)
        self.page.get_by_role('button',name='Clear filters').click()
        self.page.get_by_label('Category',exact=True).select_option('Travel')
        expect(self.rows).to_have_count(3)
        self.page.get_by_label('Search listings').fill('Tripadvisor')
        expect(self.rows.first).to_contain_text('Not named in listing')
        expect(self.rows.first.get_by_role('link')).to_have_attribute('href','https://chatgpt.com/plugins/tripadvisor')

    def test_without_js(self):
        with self.browser.new_context(offline=True,java_script_enabled=False) as ctx:
            p = ctx.new_page()
            p.goto(PAGE)
            expect(p.locator('#entries article:visible')).to_have_count(38)
            expect(p.locator('#filters')).to_be_hidden()
            expect(p.locator('#no-js-help')).to_be_visible()
            expect(p.locator('#no-js-help')).to_contain_text('Find')

if __name__ == '__main__':
    unittest.main(verbosity=2)
