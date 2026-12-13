import { it } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { EventEmitter } from 'node:events'
import { DatabaseSync } from 'node:sqlite'
import dns from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import { articleText, isPublicAddress, readArticle } from '../src/main/ipc/read-article.ts'

const source = 'https://news.example.com/a'
const paragraph = '客户拿到的每一份报告都能查到原始回答、检索词和所引用资料的出处，方便逐条复核首次刊发的时间及更新记录。'
const html = '<head><title>写作 &amp; 素材</title></head><body><nav>首页</nav><main>频道' +
  '<article><h1>说明</h1><script>不显示</script><p>' + paragraph + '</p><aside>其他文章</aside>' +
  '<p>&#x4e2d;&#25991;</p></article></main><footer>备案信息</footer></body>'

function fixture(t, page = source) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec('CREATE TABLE citations(project_id TEXT, url TEXT, cite_type TEXT, title TEXT)')
  const insert = db.prepare('INSERT INTO citations VALUES(?,?,?,?)')
  insert.run('a', page, 'cited', '项目标题')
  insert.run('b', page, 'retrieved_only', '仅检索')
  return {db}
}

function network(t, pages, addresses = [{address:'93.184.216.34',family:4}]) {
  const lookup = t.mock.method(dns, 'lookup', async () => addresses)
  const requests = []
  function request(url, opts, resolve) {
    requests.push({url, opts})
    const {status = 200, headers = {}, body = html} = pages.shift() || {}
    const res = Readable.from([Buffer.from(body)])
    res.headers = {'content-type':'text/html', ...headers}
    res.statusCode = status
    queueMicrotask(() => resolve(res))
    return new EventEmitter()
  }
  t.mock.method(http, 'get', request)
  t.mock.method(https, 'get', request)
  return {lookup, requests}
}

it('仅在项目正文引用链接精确匹配后发起请求', async t => {
  const vault = fixture(t)
  const {lookup, requests} = network(t, [])
  await assert.rejects(readArticle(vault,'b',source), /不在当前项目/)
  await assert.rejects(readArticle(vault,'a',source + '?x=1'), /不在当前项目/)
  assert.equal(lookup.mock.callCount(), 0)
  assert.equal(requests.length, 0)
})

it('拦截保留地址、本地网络、IPv4 映射与特殊用途地址', () => {
  for (const address of ['127.0.0.1','10.0.0.1','169.254.169.254','100.64.0.1','172.16.1.1',
    '192.168.1.1','198.18.0.1','224.0.0.2','255.255.255.255','::1','fe80::1','fc01::2',
    '::ffff:127.0.0.1','::ffff:c0a8:0001','64:ff9b::1','2001:db8::1','2002:c0a8:1::','2::1'])
    assert.equal(isPublicAddress(address), false, address)
  assert.equal(isPublicAddress('2606:4700:4700::1111'), true)
  assert.equal(isPublicAddress('1.1.1.1'), true)
})

it('有引用记录也禁止不安全协议、认证、混合 DNS 结果及非常规端口', async t => {
  const {requests} = network(t, [], [{address:'1.1.1.1',family:4},{address:'::1',family:6}])
  for (const url of ['file:///tmp/a','http://127.1/','http://0x7f000001/','http://[::1]/',
    'https://user:pass@news.example.com/', source + '?access_token=x','https://news.example.com:8090/',source])
    await assert.rejects(readArticle(fixture(t, url),'a',url), /仅支持公开网页/)
  assert.equal(requests.length, 0)
})

it('允许同站重定向，逐跳绑定已核验 IP，正文排除脚本、导航和广告', async t => {
  const {requests,lookup} = network(t,[{status:301,headers:{location:'/b'}},{}])
  const page = await readArticle(fixture(t),'a',source)
  assert.deepEqual(page, {url:'https://news.example.com/b',title:'写作 & 素材',text:'说明\n'+paragraph+'\n中文'})
  assert.equal(requests.length, 2)
  assert.equal(lookup.mock.callCount(), 2)
  for (const {opts} of requests) {
    assert.equal(opts.agent, false)
    assert.equal(opts.headers, undefined)
    assert.equal(opts.auth, undefined)
    opts.lookup('news.example.com', {}, (err,ip,family) => {
      assert.equal(err,null)
      assert.equal(ip,'93.184.216.34')
      assert.equal(family,4)
    })
  }
})

it('跳转不可降级、跨站或无限循环', async t => {
  const redirect = location => ({status:302,headers:{location}})
  const {requests} = network(t,[redirect('http://news.example.com/'),redirect('//other.example.com/'),
    redirect('/loop'),redirect('/loop'),redirect('/loop')])
  const vault = fixture(t)
  for (let i=0;i<3;i++) await assert.rejects(readArticle(vault,'a',source), /仅支持公开网页/)
  assert.equal(requests.length, 5)
})

it('不读二进制、超大正文及登录墙，纯文本沿用引用标题', async t => {
  const vault = fixture(t)
  network(t, [{headers:{'content-type':'application/pdf'}},{body:Buffer.alloc(2097153)},
    {body:'<html>请先登录</html>'},{headers:{'content-type':'text/plain'},body:paragraph}])
  await assert.rejects(readArticle(vault,'a',source), /仅支持/)
  await assert.rejects(readArticle(vault,'a',source), /超过/)
  await assert.rejects(readArticle(vault,'a',source), /公开正文/)
  assert.equal((await readArticle(vault,'a',source)).title,'项目标题')
  assert.equal(articleText(Buffer.from('字'.repeat(25000)),'text/plain').text.length,24000)
})

it('超时覆盖 DNS 解析，不允许解析结束后再发请求', async t => {
  const vault = fixture(t)
  let resume
  t.mock.timers.enable({apis:['setTimeout']})
  t.mock.method(dns,'lookup', () => new Promise(resolve => {resume = resolve}))
  const get = t.mock.method(https,'get', () => new EventEmitter())
  const pending = readArticle(vault,'a',source)
  t.mock.timers.tick(10001)
  await assert.rejects(pending,/超时/)
  resume([{address:'1.1.1.1',family:4}])
  await Promise.resolve()
  assert.equal(get.mock.callCount(),0)
})
