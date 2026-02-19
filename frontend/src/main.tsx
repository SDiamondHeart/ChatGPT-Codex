import React, { useEffect, useMemo, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Link, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import './index.css';

type Session = { token: string; user: { id: string; name: string; role: string; email: string } } | null;
const API = 'http://localhost:4000';
const nav = ['Dashboard','Projects','Characters','Generate','Video Studio','3D Turnaround','Action Figure Lab','Asset Library','Datasets','Model Registry','Presets','Review and Approvals','Team and Users','System Monitor and Queue'];

function useApi(session: Session) {
  return useMemo(() => async (path: string, opts: RequestInit = {}) => {
    const res = await fetch(`${API}${path}`, { ...opts, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.token || ''}`, ...(opts.headers || {}) } });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  }, [session]);
}

function Login({ onLogin }: { onLogin: (s: Session) => void }) {
  const [email, setEmail] = useState('admin@comicrepublic.internal'); const [password, setPassword] = useState('admin123');
  const submit = async () => { const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) }); onLogin(await r.json()); };
  return <div className='min-h-screen flex items-center justify-center'><div className='panel w-96 space-y-2'><h1 className='text-xl font-bold text-orange-400'>Comic Republic Login</h1><input className='w-full p-2 bg-black/30' value={email} onChange={e=>setEmail(e.target.value)}/><input type='password' className='w-full p-2 bg-black/30' value={password} onChange={e=>setPassword(e.target.value)}/><button className='bg-orange-500 px-3 py-2' onClick={submit}>Login</button></div></div>;
}

const CrudPage = ({ title, path, createBody }: any) => {
  const { api } = (window as any).ctx;
  const [items, setItems] = useState<any[]>([]); const [name, setName] = useState('');
  const load = () => api(path).then(setItems);
  useEffect(load, [path]);
  const create = async () => { await api(path, { method: 'POST', body: JSON.stringify(createBody(name)) }); setName(''); load(); };
  return <div className='space-y-3'><h2 className='text-2xl font-bold'>{title}</h2><div className='panel flex gap-2'><input className='flex-1 p-2 bg-black/30' placeholder={`Create ${title}`} value={name} onChange={e=>setName(e.target.value)}/><button className='bg-orange-500 px-3' onClick={create}>Create</button></div>{items.length===0?<div className='panel'>No data yet. Use create action.</div>:items.map(i=><div key={i.id} className='panel'>{i.name||i.title||i.id}</div>)}</div>;
};

function GeneratePage() {
  const { api } = (window as any).ctx;
  const [projects, setProjects] = useState<any[]>([]); const [jobs, setJobs] = useState<any[]>([]); const [assets, setAssets] = useState<any[]>([]);
  const [form, setForm] = useState({ projectId: '', type: 'text_to_image', mode: 'EXPLORATION', provider: 'NanoBanana', modelName: 'NanoBanana', batchCount: 1, prompt: 'Hero pose in neon city' });
  useEffect(() => { api('/projects').then((p:any[]) => {setProjects(p); if (p[0]) setForm(f=>({...f,projectId:p[0].id}));}); api('/jobs').then(setJobs); api('/assets').then(setAssets); }, []);
  const run = async ()=>{ await api('/generate',{method:'POST', body: JSON.stringify(form)}); setJobs(await api('/jobs')); };
  return <div><h2 className='text-2xl font-bold mb-3'>Generate Workspace</h2><div className='grid grid-cols-4 gap-3'>
    <div className='panel col-span-1'><h3>Prompt Panel</h3><textarea className='w-full h-32 bg-black/30 p-2' value={form.prompt} onChange={e=>setForm({...form,prompt:e.target.value})}/><button className='mt-2 bg-orange-500 px-2 py-1' onClick={run}>Queue Job</button></div>
    <div className='panel col-span-1'><h3>Controls</h3><select className='w-full bg-black/30' value={form.projectId} onChange={e=>setForm({...form,projectId:e.target.value})}>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select><select className='w-full mt-2 bg-black/30' value={form.mode} onChange={e=>setForm({...form,mode:e.target.value})}><option>CANON</option><option>EXPLORATION</option></select></div>
    <div className='panel col-span-1'><h3>Queue</h3>{jobs.slice(0,6).map(j=><div key={j.id}>{j.type} - {j.status}</div>)}</div>
    <div className='panel col-span-1'><h3>Preview</h3>{assets.slice(0,4).map(a=><div key={a.id}>{a.title}</div>)}</div>
  </div></div>;
}

function App() {
  const [session, setSession] = useState<Session>(() => JSON.parse(localStorage.getItem('session') || 'null'));
  const api = useApi(session);
  (window as any).ctx = { api, session };
  useEffect(() => { localStorage.setItem('session', JSON.stringify(session)); }, [session]);
  if (!session?.token) return <Login onLogin={setSession} />;
  const isAdmin = session.user.role === 'ADMIN';
  return <BrowserRouter><div className='flex min-h-screen'><aside className='w-64 p-3 border-r border-comic-line'><h1 className='font-bold text-orange-400 mb-3'>Comic Republic</h1><nav className='space-y-1'>{nav.map(n => ((n.includes('Admin only')||['Team and Users','System Monitor and Queue'].includes(n)) && !isAdmin) ? null : <Link key={n} className='block panel text-sm' to={`/${n.toLowerCase().replace(/\s+/g,'-')}`}>{n}</Link>)}</nav><button className='mt-2 panel w-full' onClick={()=>setSession(null)}>Logout</button></aside><main className='flex-1 p-4 overflow-auto'><Routes>
    <Route path='/' element={<Navigate to='/dashboard'/>}/>
    <Route path='/dashboard' element={<Dashboard/>}/>
    <Route path='/projects' element={<CrudPage title='Projects' path='/projects' createBody={(n:string)=>({name:n,description:''})}/>}/>
    <Route path='/characters' element={<CrudPage title='Characters' path='/characters' createBody={(n:string)=>({name:n,projectId:'seed-project'})}/>}/>
    <Route path='/generate' element={<GeneratePage/>}/>
    <Route path='/video-studio' element={<GenerateMode mode='video'/>}/>
    <Route path='/3d-turnaround' element={<GenerateMode mode='turnaround'/>}/>
    <Route path='/action-figure-lab' element={<GenerateMode mode='action_figure'/>}/>
    <Route path='/asset-library' element={<Assets/>}/>
    <Route path='/datasets' element={<CrudPage title='Datasets' path='/datasets' createBody={(n:string)=>({name:n})}/>}/>
    <Route path='/model-registry' element={<Models/>}/>
    <Route path='/presets' element={<CrudPage title='Presets' path='/presets' createBody={(n:string)=>({name:n,config:{}})}/>}/>
    <Route path='/review-and-approvals' element={<Review/>}/>
    <Route path='/team-and-users' element={isAdmin?<Users/>:<Navigate to='/dashboard'/>}/>
    <Route path='/system-monitor-and-queue' element={isAdmin?<QueuePage/>:<Navigate to='/dashboard'/>}/>
    <Route path='/profile' element={<Profile/>}/>
  </Routes></main></div></BrowserRouter>;
}

const Dashboard = () => { const { api } = (window as any).ctx; const [d, setD]=useState<any>(); useEffect(()=>{api('/dashboard').then(setD); const ev = new EventSource(`${API}/events`, { withCredentials: false }); ev.onmessage = ()=>api('/dashboard').then(setD); return ()=>ev.close();},[]); return <div className='space-y-3'><h2 className='text-2xl font-bold'>Dashboard</h2><div className='grid grid-cols-3 gap-2'>{['projects','assets','jobs'].map(k=><div key={k} className='panel'>{k}: {d?.stats?.[k]??0}</div>)}</div><div className='panel'><h3>Real Time Activity Feed</h3>{d?.events?.map((e:any)=><div key={e.id}>{e.type}: {e.message}</div>)}</div><Notifications/></div> };
const Notifications = ()=>{ const { api }=(window as any).ctx; const [items,setItems]=useState<any[]>([]); useEffect(()=>{api('/notifications').then(setItems)},[]); return <div className='panel'><h3>In-app Notifications</h3>{items.map(n=><div key={n.id}>{n.title}</div>)}<button className='mt-2 bg-orange-500 px-2' onClick={()=>api('/notifications/preferences',{method:'POST',body:'{}'})}>Save notification preferences</button></div>};
const GenerateMode = ({mode}:{mode:string})=>{ const { api }=(window as any).ctx; const [jobs,setJobs]=useState<any[]>([]); useEffect(()=>{api('/jobs').then((j:any[])=>setJobs(j.filter(x=>x.type.includes(mode))))},[]); return <div><h2 className='text-2xl font-bold'>{mode} jobs</h2><div className='panel'>{jobs.length?jobs.map(j=><div key={j.id}>{j.type}:{j.status}</div>):'No jobs yet. Use Generate page create action.'}</div></div> };
const Assets = ()=>{ const { api }=(window as any).ctx; const [q,setQ]=useState(''); const [items,setItems]=useState<any[]>([]); const load=()=>api(`/assets?q=${encodeURIComponent(q)}`).then(setItems); useEffect(load,[]); return <div><h2 className='text-2xl font-bold'>Asset Library</h2><div className='panel flex gap-2'><input value={q} onChange={e=>setQ(e.target.value)} className='flex-1 bg-black/30 p-2'/><button className='bg-orange-500 px-2' onClick={load}>Search</button></div>{items.map(a=><div className='panel mt-2' key={a.id}>{a.title} - {a.status} - {a.isCanon?'Canon':'Exploration'}</div>)}</div> };
const Models = ()=>{ const { api }=(window as any).ctx; const [items,setItems]=useState<any[]>([]); useEffect(()=>{api('/models').then(setItems)},[]); return <div><h2 className='text-2xl font-bold'>Model Registry</h2>{items.map(m=><div key={m.id} className='panel mt-2'>{m.name} {m.version} {m.retired?'(retired)':''}</div>)}</div> };
const Review = ()=>{ const { api, session }=(window as any).ctx; const [tasks,setTasks]=useState<any[]>([]); useEffect(()=>{api('/review/tasks').then(setTasks)},[]); return <div><h2 className='text-2xl font-bold'>Review and Approvals</h2>{tasks.length?tasks.map((t:any)=><div key={t.id} className='panel mt-2'>{t.asset?.title} - {t.status}<button className='ml-2 bg-green-700 px-2' onClick={async()=>{await api(`/review/tasks/${t.id}/decision`,{method:'POST',body:JSON.stringify({decision:'approve'})});setTasks(await api('/review/tasks'))}}>Approve</button></div>):<div className='panel'>No tasks. Submit from generated assets using backend endpoint.</div>}</div> };
const Users = ()=>{ const { api }=(window as any).ctx; const [u,setU]=useState<any[]>([]); useEffect(()=>{api('/admin/users').then(setU)},[]); return <div><h2 className='text-2xl font-bold'>Team and Users</h2>{u.map(x=><div className='panel mt-2' key={x.id}>{x.name} - {x.role.name}</div>)}</div> };
const QueuePage = ()=>{ const { api }=(window as any).ctx; const [q,setQ]=useState<any>(); useEffect(()=>{api('/admin/queues').then(setQ)},[]); return <div><h2 className='text-2xl font-bold'>System Monitor and Queue</h2><div className='panel'>{JSON.stringify(q)}</div></div> };
const Profile = ()=>{ const { session }=(window as any).ctx; return <div className='panel'><h2 className='text-2xl font-bold'>Profile</h2><div>{session.user.name}</div><div>{session.user.email}</div><div>{session.user.role}</div></div> };

ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);
