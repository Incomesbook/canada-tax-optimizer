"""Offline regression tests for the EMPLOYMENT request policy."""
import unittest
from email.message import Message
from urllib.error import HTTPError, URLError
from unittest.mock import patch
from employment_sources import EmploymentFetch, employment

URL='https://www23.statcan.gc.ca/imdb/p3VD.pl?Function=getVD&TVD=1305438'

def http(code,after=None):
    h=Message()
    if after is not None:h['Retry-After']=str(after)
    return HTTPError(URL,code,'fixture',h,None)

class EmploymentFetchTests(unittest.TestCase):
    def fixture(self,events,delay=10):
        ticks=[0]; calls=[]; waits=[]; pending=iter(events)
        def get(url):
            calls.append((url,ticks[0]))
            v=next(pending)
            if isinstance(v,Exception):raise v
            return v
        def sleep(s):waits.append(s);ticks[0]+=s
        f=EmploymentFetch(get,lambda:ticks[0],sleep);f.delay=delay
        return f,calls,waits

    def test_502_then_success_and_shared_delay(self):
        f,c,_=self.fixture([http(502),b'official',b'next'])
        self.assertEqual(f(URL),b'official')
        self.assertEqual(f(URL),b'next')
        self.assertEqual([x[1] for x in c],[0,10,20])

    def test_timeout_504_and_bounded_backoff(self):
        f,c,_=self.fixture([URLError(TimeoutError()),http(504),b'ok'])
        self.assertEqual(f(URL),b'ok')
        self.assertEqual([x[1] for x in c],[0,10,30])

    def test_server_delay_and_crawl_delay(self):
        f,c,_=self.fixture([http(503,35),b'ok',b'next'],25)
        self.assertEqual(f(URL),b'ok')
        self.assertEqual(f(URL),b'next')
        self.assertEqual([x[1] for x in c],[0,35,60])

    def test_retry_after_begins_at_response(self):
        ticks=[0];calls=[]
        def get(url):
            calls.append(ticks[0])
            if len(calls)==1:
                ticks[0]+=7
                raise http(503,35)
            return b'ok'
        def sleep(s):ticks[0]+=s
        f=EmploymentFetch(get,lambda:ticks[0],sleep)
        self.assertEqual(f(URL),b'ok')
        self.assertEqual(calls,[0,42])

    def test_persistent_502_fails_closed(self):
        f,c,_=self.fixture([http(502)]*3)
        with self.assertRaises(HTTPError):f(URL)
        self.assertEqual(len(c),3)

    def test_no_retry_on_policy_or_content_errors(self):
        for err in (http(403),http(429),http(404),ValueError('size'),URLError('TLS error'),http(503,90),http(503,'invalid')):
            with self.subTest(err=err):
                f,c,_=self.fixture([err])
                with self.assertRaises(type(err)):f(URL)
                self.assertEqual(len(c),1)

    def test_robots_denied_never_fetches_tree(self):
        with patch('employment_sources.m.get',return_value=b'User-agent: *\nDisallow: /imdb/\n') as get:
            with self.assertRaisesRegex(ValueError,'robots denied'):employment('EMPLOYMENT')
            get.assert_called_once_with('https://www23.statcan.gc.ca/robots.txt')

if __name__=='__main__':unittest.main()
