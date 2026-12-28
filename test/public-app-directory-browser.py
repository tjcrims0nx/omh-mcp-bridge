"""Offline browser acceptance on the actual portal file, no account or network required."""
import os, shutil, unittest
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
ROOT=Path(__file__).resolve().parents[1]
PAGE=(ROOT/'connectors/public-app-directory/index.html').as_uri()
class DeveloperPlugins(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pw=sync_playwright().start()
        cls.browser=cls.pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'))
    @classmethod
    def tearDownClass(cls): cls.browser.close();cls.pw.stop()
    def setUp(self):
        self.ctx=self.browser.new_context(offline=True,viewport={'width':390,'height':844})
        self.addCleanup(self.ctx.close)
        self.external=[];self.errors=[]
        self.ctx.on('request',lambda r:self.external.append(r.url) if r.url.startswith(('http:','https:')) else None)
        self.page=self.ctx.new_page(); self.page.set_default_timeout(5000); self.page.on('pageerror',lambda e:self.errors.append(str(e)))
        self.page.goto(PAGE);self.rows=self.page.locator('#entries article:visible');self.query=self.page.get_by_role('searchbox',name='Search plugins')
    def tearDown(self): self.assertEqual(self.external,[]);self.assertEqual(self.errors,[])
    def filter(self):
        if not self.page.locator('#controls').evaluate('(e)=>e.open'):self.page.get_by_text('Filter plugins',exact=True).click()
    def test_real_hub_entry_guides_and_back(self):
        self.page.goto((ROOT/'connectors/index.html').as_uri())
        self.page.get_by_role('link',name='Browse developer plugins').click();expect(self.rows).to_have_count(15)
        self.page.get_by_role('link',name='Setup guide for GitHub',exact=True).click()
        self.assertEqual(self.page.url,(ROOT/'connectors/github/README.md').as_uri());self.page.go_back()
        expect(self.page.get_by_role('heading',name='Plugins',exact=True)).to_be_visible()
    def test_filters_keyboard_reset(self):
        self.query.fill('gOoglE slides');expect(self.rows).to_have_count(1);expect(self.rows.get_by_role('heading')).to_have_text('Google Drive')
        self.filter();self.page.get_by_role('combobox',name='Category',exact=True).select_option('Code & CI');expect(self.page.locator('#empty')).to_be_visible()
        self.page.get_by_role('button',name='Clear filters').press('Enter');expect(self.query).to_be_focused();expect(self.rows).to_have_count(15)
        self.filter();self.page.get_by_role('combobox',name='OpenMind support',exact=True).select_option('operator-preview');expect(self.rows).to_have_count(3)
        self.page.get_by_role('combobox',name='Category',exact=True).select_option('Code & CI');expect(self.rows.get_by_role('heading')).to_have_text('GitHub')
    def test_references_and_no_fake_connect(self):
        self.filter();self.page.get_by_role('combobox',name='OpenMind support',exact=True).select_option('reference-only');expect(self.rows).to_have_count(12)
        self.assertEqual(self.rows.get_by_role('link',name='Setup guide',exact=False).count(),0)
        expect(self.page.get_by_role('link',name='Reference for CircleCI (external)',exact=True)).to_have_attribute('href','https://circleci.com/docs/api/v2/')
        self.assertEqual(self.page.locator("input[type=password], form").count(),0)
        for q in ['Booking.com','Instacart','Spotify','<script>bad</script>']:
            self.query.fill(q);expect(self.rows).to_have_count(0);expect(self.page.get_by_role('status')).to_have_text('0 plugins shown')
    def test_chip_reveals_filtered_tool(self):
        self.query.fill('nothingmatches');expect(self.rows).to_have_count(0); self.page.get_by_role('link',name='Notion',exact=True).click()
        expect(self.rows).to_have_count(15);self.assertTrue(self.page.url.endswith('#plugin-notion'));expect(self.query).to_have_value('')
    def test_layout_keyboard_and_screenshots(self):
        for width,height in [(320,568),(390,844),(768,1024),(1200,800),(667,375)]:
            self.page.set_viewport_size({'width':width,'height':height})
            self.assertTrue(self.page.evaluate('document.documentElement.scrollWidth <= innerWidth'),width)
            expect(self.query).to_be_visible()
            self.query.scroll_into_view_if_needed(); self.query.focus();expect(self.query).to_be_focused()
            if width in (390,1200) and os.environ.get('OMH_CATALOG_CAPTURE_DIR'):
                self.page.evaluate('scrollTo(0,0)')
                self.page.screenshot(path=str(Path(os.environ['OMH_CATALOG_CAPTURE_DIR'])/f'plugins-{width}.png'))
        self.page.set_viewport_size({'width':390,'height':844});self.page.evaluate('document.documentElement.style.fontSize="200%"')
        self.assertTrue(self.page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
    def test_no_js(self):
        with self.browser.new_context(offline=True,java_script_enabled=False) as ctx:
            p=ctx.new_page();p.goto(PAGE);expect(p.locator('#entries article:visible')).to_have_count(15)
            expect(p.locator('#searchbar')).to_be_hidden();expect(p.locator('#no-js-help')).to_contain_text('Find')
if __name__=='__main__': unittest.main(verbosity=2)
