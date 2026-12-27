#!/usr/bin/env node
// A new Pi SDK process. No interactive session, credential writes, shell tool or transcript.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

export function boundedPath(root, requested, readable, writable, mutation = false) {
  const candidate = path.resolve(root, requested);
  const relative = path.relative(root, candidate);
  if (!relative || relative.startsWith('..' + path.sep) || path.isAbsolute(relative) ||
      !readable.has(relative) || (mutation && !writable.has(relative))) {
    throw new Error('Path is outside this task permission set');
  }
  if (fs.realpathSync(candidate) !== candidate || !fs.statSync(candidate).isFile()) {
    throw new Error('Only regular task files are allowed');
  }
  return candidate;
}

async function main() {
  const [packageRoot, taskFolder, configFolder, mode] = process.argv.slice(2);
  if (!packageRoot || !taskFolder || !configFolder) throw new Error('Arguments: PI_PACKAGE TASK_FOLDER PI_CONFIG [--probe]');
  const folder = fs.realpathSync(taskFolder);
  const root = fs.realpathSync(path.join(folder, 'checkout'));
  const state = JSON.parse(fs.readFileSync(path.join(folder, 'task.json'), 'utf8'));
  const settings = JSON.parse(fs.readFileSync(path.join(configFolder, 'settings.json'), 'utf8'));
  const sdk = await import(pathToFileURL(path.join(packageRoot, 'dist/index.js')));
  const {ReadOnlyAuthStorage} = await import(pathToFileURL(path.join(packageRoot, 'dist/core/auth-storage.js')));
  const agentDir = path.join(folder, 'pi-state');
  fs.mkdirSync(agentDir, {recursive:true});
  const settingsManager = sdk.SettingsManager.inMemory({
    defaultProvider:settings.defaultProvider, defaultModel:settings.defaultModel,
    defaultThinkingLevel:settings.defaultThinkingLevel,
    modelThinkingLevels:settings.modelThinkingLevels,
    compaction:{enabled:false}, retry:{enabled:false}, enableAnalytics:false,
  });
  // Read-only credentials deliberately refuse refresh, so concurrent Pi auth cannot be changed.
  const modelRuntime = await sdk.ModelRuntime.create({
    credentials:new ReadOnlyAuthStorage(path.join(configFolder, 'auth.json')),
    modelsPath:fs.existsSync(path.join(configFolder,'models.json')) ? path.join(configFolder,'models.json') : null,
    modelsStorePath:path.join(agentDir,'models-cache.json'), allowModelNetwork:false,
    refreshOnCreate:false,
  });
  const model = modelRuntime.getModel(settings.defaultProvider, settings.defaultModel);
  if (!model) throw new Error('Configured default model is unavailable in installed Pi catalog');
  const metrics = {
    client:'Pi SDK', version:JSON.parse(fs.readFileSync(path.join(packageRoot,'package.json'),'utf8')).version,
    task:state.task, provider:model.provider, model:model.id, thinking:null,
    status:'prepared', seconds:0, assistant_messages:0, tool_calls:0, tool_errors:0,
    usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0}, usage_observed:false,
    reported_cost_usd:null, billed_cost_usd:null, human_repair:false,
    tools:['read_project_file','edit_project_file'], stop_reasons:[],
    limits:['three synthetic narrow tasks; no model ranking', 'read/edit only; supervisor grades after diff review',
            'file permissions are not an OS sandbox', 'no credential refresh or session persistence'],
  };
  const readable = new Set(Object.entries(state.expected).filter(([,v])=>v && !v.link).map(([p])=>p));
  const writable = new Set(state.allowed);
  const guard = (definition,name,mutation) => ({
    ...definition, name, label:name,
    async execute(id,args,signal,onUpdate,ctx) {
      const safe = boundedPath(root,args.path,readable,writable,mutation);
      return definition.execute(id,{...args,path:safe},signal,onUpdate,ctx);
    },
  });
  const customTools = [
    guard(sdk.createReadToolDefinition(root),'read_project_file',false),
    guard(sdk.createEditToolDefinition(root),'edit_project_file',true),
  ];
  // Custom resource loader: no global/project extensions, MCP, installs, extra context or packages.
  const empty = () => ({diagnostics:[]});
  const resourceLoader = {
    getExtensions:()=>({extensions:[],errors:[],runtime:sdk.createExtensionRuntime()}),
    getSkills:()=>({skills:[],...empty()}), getPrompts:()=>({prompts:[],...empty()}),
    getThemes:()=>({themes:[],...empty()}),
    getAgentsFiles:()=>({agentsFiles:[{path:path.join(root,'AGENTS.md'),content:fs.readFileSync(path.join(root,'AGENTS.md'),'utf8')}]}),
    getSystemPrompt:()=>undefined, getSystemPromptSource:()=>undefined,
    getAppendSystemPrompt:()=>[],getAppendSystemPromptSources:()=>[],
    extendResources:()=>{}, reload:async()=>{},
  };
  let session, timer;
  const started = Date.now();
  const save = () => fs.writeFileSync(path.join(folder,'agent-metrics.json'),JSON.stringify(metrics,null,2)+'\n');
  try {
    ({session} = await sdk.createAgentSession({cwd:root,agentDir,modelRuntime,model,
      settingsManager,sessionManager:sdk.SessionManager.inMemory(root),resourceLoader,
      noTools:'builtin',tools:metrics.tools,customTools}));
    metrics.thinking = session.thinkingLevel;
    if (JSON.stringify([...session.getActiveToolNames()].sort()) !== JSON.stringify([...metrics.tools].sort())) {
      throw new Error('Unexpected active tools');
    }
    if (mode === '--probe') {
      metrics.status='probe-only';
      console.log(JSON.stringify({provider:metrics.provider,model:metrics.model,thinking:metrics.thinking,
        tools:metrics.tools,available_comparison_models:modelRuntime.getModels(model.provider)
          .filter(m=>m.id.includes('6.3') || m.id.includes('6.2-sol')).map(m=>m.id)}));
      return;
    }
    session.subscribe(event=>{
      if (event.type==='tool_execution_start') metrics.tool_calls++;
      if (event.type==='tool_execution_end' && event.isError) metrics.tool_errors++;
      if (event.type==='message_end' && event.message.role==='assistant') {
        const message=event.message;
        metrics.assistant_messages++;
        if (message.stopReason) metrics.stop_reasons.push(message.stopReason);
        if (message.usage) {
          metrics.usage_observed=true;
          for (const key of Object.keys(metrics.usage)) metrics.usage[key]+=Number(message.usage[key]||0);
          if (Number.isFinite(message.usage.cost?.total)) metrics.reported_cost_usd=(metrics.reported_cost_usd||0)+message.usage.cost.total;
        }
        if (metrics.assistant_messages>=30) {metrics.status='turn-limit';void session.abort();}
      }
    });
    timer=setTimeout(()=>{metrics.status='timeout';void session.abort();},300000);
    metrics.status='running';save();
    const prompt=fs.readFileSync(path.join(folder,'prompt.txt'),'utf8')+
      '\n本次已授权修复这个隔离副本。先按根宪章阅读 PROJECT-STATUS.md、决策索引和相关项目 Skill。'+
      '\n工具仅限读取副本文件和编辑指定文件；无法执行命令。完成最小修复后交由外部评分器验收，不宣称测试通过。'+
      '\n不要请求启动其他 Agent、安装、修改测试或访问副本之外。';
    await session.prompt(prompt);
    if (metrics.status==='running') metrics.status=metrics.stop_reasons.some(r=>['error','aborted'].includes(r)) ? 'model-error' : 'completed';
  } catch(error) {
    metrics.status='blocked';
    // Error strings can carry provider responses. Persist only a category, never raw responses.
    metrics.error_type=error?.name || 'Error';
  } finally {
    clearTimeout(timer);
    session?.dispose();
    metrics.seconds=Math.round((Date.now()-started)/10)/100;
    save();
  }
  console.log(JSON.stringify(metrics));
  if (metrics.status!=='completed') process.exitCode=2;
}

if (process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(()=>{console.error('Pi trial blocked before model invocation; check installed SDK/configuration.');process.exitCode=2;});
}
