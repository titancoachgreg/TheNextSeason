import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { QueryClient, QueryClientProvider, useQueries, useQueryClient } from "@tanstack/react-query";
import { ClerkProvider, SignIn, SignUp, Show, useClerk, useUser } from "@clerk/react";
import { publishableKeyFromHost } from "@clerk/react/internal";
import { shadcn } from "@clerk/themes";
import { ErrorBoundary } from "@/components/error-boundary";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import { AccountCard, AcceptInvitationPage, activeGroupKey, EmailInviteForm, GroupInvitationList, GroupSwitcher, MemberRoleControl, GroupMembershipActions, MyGroupInvitations } from "@/components/AccountAndGroups";
import { DeleteGroupCard } from "@/components/DeleteGroupCard";
import { RenameGroupForm } from "@/components/RenameGroupForm";
import { DeleteAccountCard } from "@/components/DeleteAccountCard";
import { UserTimeZoneProvider, useUserTimeZone } from "@/components/UserTimeZone";
import { CatchTimeline } from "@/components/CatchTimeline";
import { accountDate, localDateTimeToIso, localDateTimeValue } from "@/lib/timeZone";
import { getFishLoggedOnSpot, getNearbyFish } from "@/lib/savedSpotFish";
import { catchHistoryRefreshOptions, clearGroupSwitchQueryCache, savedSpotCatchRefreshOptions } from "@/lib/catchQueryInvalidation";
import { createCatchMutationSuccessCallbacks } from "@/lib/catchMutationSuccessCallbacks";
import { catchDraftStorageKey, hasUnassignedLegacyCatchDraft, quarantineLegacyCatchDraft } from "@/lib/catchDraftStorage";
import { GroupMapRequirement } from "@/components/AccountAndGroups";
import { pendingInvitationKey, resolvePendingInvitation } from "@/lib/invitationContext";
import "./savedSpotFish.css";
import {
  getHealthCheckQueryKey, useHealthCheck, getGetMeQueryKey, getGetCurrentGroupQueryKey, getListCatchesQueryKey, getListCatchesQueryOptions, getListSpeciesQueryKey, getListSavedLocationsQueryKey,
  getGetCatchQueryKey, getGetSummaryQueryKey, getGetCatchTimelineQueryKey, useGetCatchTimeline, useGetMe, useGetCurrentGroup, useListCatches,
  useListSpecies, useCreateGroup, useJoinGroup, useRotateGroupInvite, useCreateCatch,
  useGetCatch, useUpdateCatch, useDeleteCatch, useSplitCatchBatch, useGetSummary, useRequestUploadUrl, useDeleteUploadedPhoto, useRemoveGroupMember,
  useListSavedLocations, useCreateSavedLocation, useUpdateSavedLocation, useDeleteSavedLocation,
} from "@workspace/api-client-react";
import type { SavedLocation, GetSummaryParams, ListCatchesParams } from "@workspace/api-client-react";
import { Route, Switch, Link, Redirect, useLocation, Router as WouterRouter } from "wouter";
import { Marker, MapContainer, Popup, TileLayer, useMap, useMapEvents } from "react-leaflet";
import { fishMapIcon, selectedFishMapIcon, savedLocationMapIcon, locationIconLabel, LocationIcon, LocationIconPicker, type LocationIconName } from "@/components/LocationIcons";
import {
  Anchor, ArrowDown, ArrowLeft, ArrowRight, BarChart3, Check, ChevronDown, ChevronRight,
  CircleHelp, Compass, Copy, Expand, Fish, Gauge, History, ImagePlus, LocateFixed, LogOut, MapPin, Menu,
  Plus, RefreshCw, Settings, Share2, ShieldCheck, SlidersHorizontal, Sparkles, Users,
  Weight, X, Ruler, Waves, CalendarDays, Crosshair, Trash2, Pencil, Search, Camera,
} from "lucide-react";

const queryClient = new QueryClient();
const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");
const clerkPubKey = publishableKeyFromHost(window.location.hostname, import.meta.env.VITE_CLERK_PUBLISHABLE_KEY);
const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;
if (!clerkPubKey) throw new Error("Missing VITE_CLERK_PUBLISHABLE_KEY in .env file");
function stripBase(path: string) { return basePath && path.startsWith(basePath) ? path.slice(basePath.length) || "/" : path; }
const appearance = {
  theme: shadcn, cssLayerName: "clerk",
  options: { logoPlacement: "inside" as const, logoLinkUrl: basePath || "/", logoImageUrl: `${window.location.origin}${basePath}/logo.svg` },
  variables: {
    colorPrimary: "#176b70", colorForeground: "#17343e", colorMutedForeground: "#61797c",
    colorDanger: "#b74f42", colorBackground: "#fffdf7", colorInput: "#f4f4ed",
    colorInputForeground: "#17343e", colorNeutral: "#bdcfca", fontFamily: "DM Sans, sans-serif", borderRadius: "0.7rem",
  },
  elements: {
    profileSection__danger: { display: "none" as const },
    rootBox: "w-full flex justify-center", cardBox: "bg-[#fffdf7] rounded-2xl w-[440px] max-w-full overflow-hidden shadow-xl",
    card: "!shadow-none !border-0 !bg-transparent !rounded-none", footer: "!shadow-none !border-0 !bg-transparent !rounded-none",
    headerTitle: "text-[#17343e] font-bold", headerSubtitle: "text-[#61797c]", socialButtonsBlockButtonText: "text-[#17343e] font-semibold",
    formFieldLabel: "text-[#17343e] font-semibold", footerActionLink: "text-[#176b70] font-bold", footerActionText: "text-[#61797c]",
    dividerText: "text-[#61797c]", identityPreviewEditButton: "text-[#176b70]", formFieldSuccessText: "text-[#176b70]",
    alertText: "text-[#17343e]", logoBox: "rounded-xl", logoImage: "max-h-10", socialButtonsBlockButton: "border-[#bdcfca] rounded-lg",
    formButtonPrimary: "bg-[#176b70] hover:bg-[#10585d] rounded-lg font-bold", formFieldInput: "bg-[#f4f4ed] border-[#bdcfca] rounded-lg text-[#17343e]",
    footerAction: "text-[#61797c]", dividerLine: "bg-[#bdcfca]", alert: "rounded-lg", otpCodeFieldInput: "rounded-lg",
    formFieldRow: "gap-2", main: "gap-4",
  },
};

type CatchRecord = { id:string; quantity:number; speciesId:string; speciesName:string; anglerUserId:string; anglerName:string; caughtAt:string; latitude:number|null; longitude:number|null; savedLocationId?:string|null; savedLocationName?:string|null; weightLb:number|null; lengthIn:number|null; girthIn:number|null; baitOrLure:string|null; technique:string|null; notes:string|null; catchAndRelease:boolean|null; photoPath:string|null };
type CatchDraft = { quantity:string; speciesId:string; caughtAt:string; timeZone?:string; latitude:string; longitude:string; savedLocationId:string; weightLb:string; lengthIn:string; girthIn:string; baitOrLure:string; technique:string; notes:string; catchAndRelease:boolean; photoPath:string };
type SplitFishDraft = { weightLb:string; lengthIn:string; girthIn:string };
const emptySplitFish = ():SplitFishDraft => ({weightLb:"",lengthIn:"",girthIn:""});
const blankDraft: CatchDraft = { quantity:"1", speciesId:"", caughtAt:"", latitude:"", longitude:"", savedLocationId:"", weightLb:"", lengthIn:"", girthIn:"", baitOrLure:"", technique:"", notes:"", catchAndRelease:true, photoPath:"" };
const valueOrDash = (v:number|null|undefined,unit:string) => v == null ? "—" : `${v} ${unit}`;
const fishCount = (catches:CatchRecord[]) => catches.reduce((sum, item) => sum + item.quantity, 0);
const fishLabel = (quantity:number) => `${quantity} fish`;
const catchLabel = (c:CatchRecord) => c.quantity > 1 ? `${c.quantity} × ${c.speciesName}` : c.speciesName;
const imageUrl = (path:string|null|undefined) => path ? `/api/storage${path}` : "";

function RoutedErrorBoundary({children}:{children:ReactNode}) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}
function Button({children,onClick,href,variant="solid",className="",disabled=false,type="button"}:{children:ReactNode;onClick?:()=>void;href?:string;variant?:"solid"|"outline"|"quiet"|"danger";className?:string;disabled?:boolean;type?:"button"|"submit"}) {
  const cls=`btn btn-${variant} ${className}`;
  return href ? <Link href={href} className={cls} data-testid="link-action">{children}</Link> : <button type={type} disabled={disabled} onClick={onClick} className={cls} data-testid="button-action">{children}</button>;
}
function Brand({inverse=false}:{inverse?:boolean}) { return <Link href="/" className={`brand ${inverse?"brand-inverse":""}`} data-testid="link-home"><span className="brand-mark"><Waves size={21}/></span><span>The Next Season<span className="brand-sub">FISHING</span></span></Link>; }
function Shell({children,title,eyebrow,showLogActions=true}:{children:ReactNode;title:string;eyebrow?:string;showLogActions?:boolean}) {
  const [open,setOpen]=useState(false);
  const {signOut}=useClerk();
  const nav=[["/map","Lake map",Compass],["/groups","My groups",Users],["/history","Catch history",History],["/settings","Group settings",Settings],["/account","My account",Pencil]] as const;
  const isNavActive=(path:string)=>{const currentPath=stripBase(window.location.pathname);return path==="/history"?currentPath===path||currentPath.startsWith(`${path}/`):currentPath===path};
  return <div className="app-shell">
    <aside className={`sidebar ${open?"sidebar-open":""}`}>
      <div className="sidebar-top"><Brand inverse/><button className="mobile-close" onClick={()=>setOpen(false)} aria-label="Close menu"><X/></button></div>
      <div className="lake-tag"><span className="live-dot"/> SMITH MOUNTAIN LAKE</div>
      <GroupSwitcher/>
      <nav className="side-nav">{nav.map(([path,label,Icon])=><Link key={path} href={path} className={`nav-item ${isNavActive(path)? "nav-active":""}`} onClick={()=>setOpen(false)} data-testid={`nav-${label.toLowerCase().replaceAll(" ","-")}`}><Icon size={19}/><span>{label}</span><ChevronRight size={15} className="nav-arrow"/></Link>)}</nav>
      <div className="sidebar-bottom">
        {showLogActions&&<Link href="/catch/new" className="sidebar-log" data-testid="link-log-catch"><Plus size={19}/> Log a catch <span>+</span></Link>}
        <div className="sidebar-note"><Anchor size={17}/><span>Every day on the water<br/><strong>becomes part of the story.</strong></span></div>
        <button className="logout-link" onClick={()=>signOut({redirectUrl:basePath||"/"})} data-testid="button-sign-out"><LogOut size={16}/> Sign out</button>
      </div>
    </aside>
    {open&&<button className="scrim" onClick={()=>setOpen(false)} aria-label="Close navigation"/>}
    <main className="main-area">
      <header className="topbar"><button onClick={()=>setOpen(true)} className="menu-toggle" aria-label="Open navigation"><Menu/></button><div className="crumb"><span>Smith Mountain Lake</span><ChevronRight size={14}/><strong>{title}</strong></div><div className="top-actions"><span className="weather-pill"><span className="sun-dot"/> ON THE WATER</span>{showLogActions&&<Link href="/catch/new" className="top-log" data-testid="link-quick-log"><Plus size={17}/> <span>Log catch</span></Link>}</div></header>
      <div className="page-content">{eyebrow&&<div className="page-eyebrow">{eyebrow}</div>}{children}</div>
    </main>
  </div>;
}
function PageHeader({kicker,title,description,action}:{kicker:string;title:string;description:string;action?:ReactNode}) {return <div className="page-heading"><div><div className="kicker">{kicker}</div><h1>{title}</h1><p>{description}</p></div>{action}</div>;}
function Notice({children,kind="info"}:{children:ReactNode;kind?:"info"|"error"|"success"}) {return <div className={`notice notice-${kind}`} role="status">{kind==="error"?<CircleHelp size={18}/>:kind==="success"?<Check size={18}/>:<Waves size={18}/>}<span>{children}</span></div>;}
function ErrorState({retry}:{retry:()=>void}) {return <div className="empty-state"><div className="empty-icon"><RefreshCw/></div><h3>Couldn’t load this water</h3><p>Check your connection and give it another try.</p><Button variant="outline" onClick={retry}><RefreshCw size={16}/> Try again</Button></div>;}
function LoadingRows() {return <div className="skeleton-list" aria-label="Loading catches">{[1,2,3].map(n=><div className="skeleton-row" key={n}><i/><span/><span/><b/></div>)}</div>;}

function Landing() {
  const {isSignedIn,isLoaded}=useUser();
  const me=useGetMe({query:{queryKey:getGetMeQueryKey(),enabled:isSignedIn}});
  const health=useHealthCheck({query:{queryKey:getHealthCheckQueryKey(),retry:1}});
  if(isSignedIn) {
    if(!isLoaded||me.isLoading)return <div className="auth-loading"><div className="brand-mark"><Waves/></div><span/></div>;
    if(me.isError)return <div className="auth-loading"><Notice kind="error">Couldn’t load your groups. <button type="button" className="account-link" onClick={()=>void me.refetch()}>Try again</button></Notice></div>;
    return <Redirect to={me.data?.groups?.length?"/groups":"/group/setup"}/>;
  }
  return <div className="landing">
    <header className="landing-nav"><Brand/><div className="landing-nav-right"><a href="#how-it-works">How it works</a><Link href="/sign-in" className="nav-signin" data-testid="link-sign-in">Sign in <ArrowRight size={15}/></Link></div></header>
    <section className="hero">
      <div className="hero-copy"><div className="overline"><span className="live-dot"/> YOUR CREW. YOUR LAKE. YOUR NEXT SEASON.</div><h1>The next season<br/>starts <em>here.</em></h1><p className="hero-intro">A shared fishing log for the people you fish with. Every catch, every cove, every story—right where it happened.</p><div className="hero-actions"><Link href="/sign-up" className="btn btn-solid btn-large" data-testid="link-get-started">Start your next season <ArrowRight size={18}/></Link><Link href="/sign-in" className="text-link" data-testid="link-existing-user">Already have a logbook? Sign in</Link></div><div className="trust-line"><ShieldCheck size={16}/> Private to your group. Always.</div></div>
      <div className="hero-art" aria-label="Illustrated Smith Mountain Lake at sunrise"><div className="art-stamp">SML<br/><small>37°06′ N</small></div><div className="sun-disc"/><div className="mountain mountain-back"/><div className="mountain mountain-front"/><div className="water-lines"><i/><i/><i/><i/><i/></div><div className="art-boat"><span/></div><div className="art-caption"><span>SMITH MOUNTAIN LAKE</span><b>Virginia, USA</b></div></div>
    </section>
    <section className="landing-stats"><div><strong>One</strong><span>shared family log</span></div><div><strong>Every</strong><span>catch remembered</span></div><div><strong>Right here</strong><span>on Smith Mountain Lake</span></div><div className="stat-health"><span className={health.isError?"health-down":"health-up"}/>{health.isLoading?"Checking the water...":health.isError?"Service unavailable":"All systems ready"}</div></section>
    <section className="story-section" id="how-it-works"><div className="story-mark"><Fish size={31}/></div><div><div className="kicker">A BETTER KIND OF FISHING LOG</div><h2>Made for the ride home.<br/><em>And the stories after.</em></h2></div><p>Quick to use with wet hands. Easy to share around the dock. Private to your crew, so the spots and the stories stay yours.</p></section>
    <section className="how-section"><div className="how-heading"><div className="kicker">THREE SIMPLE THINGS</div><h2>From first cast<br/>to family lore.</h2></div><div className="how-steps"><article><span>01</span><MapPin/><h3>Drop a pin</h3><p>Mark the cove or point where it happened on a real lake map.</p></article><article><span>02</span><Fish/><h3>Log the catch</h3><p>Species, size, lure, angler. Capture the details while they’re fresh.</p></article><article><span>03</span><Users/><h3>Keep it together</h3><p>Your group’s catches and milestones in one private place.</p></article></div></section>
    <section className="landing-cta"><div><div className="kicker">THE NEXT ONE’S YOURS</div><h2>Make this one<br/><em>easy to remember.</em></h2></div><Link href="/sign-up" className="btn btn-cream btn-large">Create a group logbook <ArrowRight size={18}/></Link></section>
    <footer className="landing-footer"><Brand inverse/><span>A private logbook for life on Smith Mountain Lake.</span><span>Made for the people who fish together.</span></footer>
  </div>;
}

function GroupSelectionPage() {
  const {isLoaded,isSignedIn}=useUser();
  const me=useGetMe({query:{queryKey:getGetMeQueryKey(),enabled:isSignedIn}});
  if(!isLoaded||isSignedIn&&me.isLoading)return <div className="auth-loading"><div className="brand-mark"><Waves/></div><span/></div>;
  if(!isSignedIn)return <Redirect to="/sign-in"/>;
  if(me.isError)return <Shell title="My groups" showLogActions={false}><section className="groups-home-card"><Notice kind="error">Couldn’t load your groups. <button type="button" className="account-link" onClick={()=>void me.refetch()}>Try again</button></Notice></section></Shell>;
  const groups=me.data?.groups??[];
  if(!groups.length)return <Redirect to="/group/setup"/>;
  const openGroup=(groupId:string)=>{localStorage.setItem(activeGroupKey,groupId);clearGroupSwitchQueryCache(queryClient);window.location.assign(`${basePath}/map`)};
  return <Shell title="My groups" showLogActions={false}>
    <section className="groups-home-card" aria-labelledby="groups-home-title">
      <div className="kicker">YOUR FISHING CREWS</div><h1 id="groups-home-title">Choose a group</h1><p className="groups-home-description">Open the logbook for the crew you’re fishing with.</p>
      <div className="groups-home-list">{groups.map(group=><button className="group-choice-card" key={group.groupId} type="button" onClick={()=>openGroup(group.groupId)} data-testid={`button-open-group-${group.groupId}`}>
        <span className="group-choice-icon"><Users size={19}/></span><span className="group-choice-copy"><strong>{group.name}</strong><span>{group.role.charAt(0).toUpperCase()+group.role.slice(1)}</span></span><span className="group-choice-action">Open group <ArrowRight size={16}/></span>
      </button>)}</div>
      <Button href="/group/setup" variant="outline"><Plus size={16}/> Create or join another group</Button>
    </section>
  </Shell>;
}

function HomeMap() {
  const {data:me}=useGetMe(); const {data:group}=useGetCurrentGroup({query:{queryKey:getGetCurrentGroupQueryKey(),enabled:!!me?.groups?.length}});
  const catches=useListCatches({limit:100}); const locations=useListSavedLocations(); const summary=useGetSummary();
  return <Shell title="Lake map"><section className="welcome-row"><div><div className="kicker">YOUR GROUP’S WATER</div><h1>Good morning{me?.user?.displayName?`, ${me.user.displayName.split(" ")[0]}`:""}.</h1><p>{group?.name??"Your shared Smith Mountain Lake logbook"}</p></div><div className="welcome-actions"><Button href="/history" variant="outline"><History size={16}/> All catches</Button><Button href="/catch/new"><Plus size={18}/> Log a catch</Button></div></section>
     <div className="dashboard-grid"><section className="map-panel"><div className="panel-head"><div><div className="kicker">THE LAKE, TOGETHER</div><h2>Catch map</h2></div><Link href="/map" className="panel-link">Explore map <ArrowRight size={15}/></Link></div><MapSurface catches={catches.data?.catches??[]} savedLocations={locations.data??[]} compact/><div className="map-footer"><span><i className="map-dot"/> {fishCount((catches.data?.catches??[]).filter(c=>c.latitude!=null&&c.longitude!=null))} fish plotted · {catches.data?.catches.length??0} of {catches.data?.total??0} logs loaded</span><span>{summary.data?.totalCatches??"—"} fish in logbook · {locations.data?.length??0} saved {locations.data?.length===1?"spot":"spots"}</span></div></section>
       <section className="side-column"><div className="stat-feature"><div className="stat-feature-top"><span>YOUR CREW HAS LOGGED</span><Fish size={20}/></div><strong>{summary.data?.totalCatches??"—"}</strong><span>fish on the lake</span><div className="feature-bottom"><span><Users size={15}/> {summary.data?.anglerCount??"—"} anglers</span><span>{summary.data?.speciesCount??"—"} species</span></div></div>
        <div className="recent-panel"><div className="panel-head"><div><div className="kicker">LATEST ON THE WATER</div><h2>Recent catches</h2></div><Link href="/history" className="panel-link">View all <ArrowRight size={15}/></Link></div>{catches.isLoading?<LoadingRows/>:catches.isError?<ErrorState retry={()=>catches.refetch()}/>:catches.data?.catches.length?<CatchList catches={catches.data.catches.slice(0,4)}/>:<EmptyCatches/>}</div></section></div>
    <div className="tip-strip"><Sparkles size={18}/><span><strong>Every catch makes the map better.</strong> Log your first one and start building your crew’s lake story.</span><Button variant="quiet" href="/catch/new">Log a catch <ArrowRight size={15}/></Button></div>
  </Shell>;
}
type MapPin = {lat:number;lng:number};
type SavedLocationRecord = SavedLocation;
function MapClickHandler({onPick}:{onPick:(lat:number,lng:number)=>void}) {
  useMapEvents({click:event=>onPick(event.latlng.lat,event.latlng.lng)});
  return null;
}
function MapFocus({focusPoint}:{focusPoint?:MapPin}) {
  const map=useMap();
  const lat=focusPoint?.lat??null,lng=focusPoint?.lng??null;
  useEffect(()=>{if(lat!=null&&lng!=null)map.flyTo([lat,lng],Math.max(map.getZoom(),13),{duration:.45})},[map,lat,lng]);
  return null;
}
const savedSpotRadiusKey="the-next-season-fishing:saved-spot-radius-meters";
const defaultSavedSpotRadiusMeters=50;
const maxSavedSpotRadiusMeters=10000;
function readSavedSpotRadius() {
  try {
    const saved=Number(localStorage.getItem(savedSpotRadiusKey));
    if(Number.isInteger(saved)&&saved>=1&&saved<=maxSavedSpotRadiusMeters)return saved;
  } catch {}
  return defaultSavedSpotRadiusMeters;
}
function useSavedSpotRadius() {
  const [settings,setSettings]=useState(()=>{const meters=readSavedSpotRadius();return {meters,input:String(meters)}});
  useEffect(()=>{try{localStorage.setItem(savedSpotRadiusKey,String(settings.meters))}catch{}},[settings.meters]);
  const setInput=(input:string)=>setSettings(previous=>{
    const meters=Number(input);
    const valid=input.trim()!==""&&Number.isInteger(meters)&&meters>=1&&meters<=maxSavedSpotRadiusMeters;
    return {input,meters:valid?meters:previous.meters};
  });
  const commitInput=()=>setSettings(previous=>{
    const meters=Number(previous.input);
    if(!previous.input.trim()||!Number.isInteger(meters)||meters<1||meters>maxSavedSpotRadiusMeters)return {...previous,input:String(previous.meters)};
    return {meters,input:String(meters)};
  });
  return {radiusMeters:settings.meters,radiusInput:settings.input,setInput,commitInput};
}
function SavedSpotFishSummary({location,catches,radiusMeters,loading=false,error=false}:{location:SavedLocationRecord;catches:CatchRecord[];radiusMeters:number;loading?:boolean;error?:boolean}) {
  const loggedFish=getFishLoggedOnSpot(location,catches);
  const nearbyFish=getNearbyFish(location,catches,radiusMeters);
  return <div className="saved-spot-fish-summary" data-testid={`text-saved-spot-fish-${location.id}`}>
    {loading?<span>Loading catch details…</span>:error?<span>Catch details couldn’t be loaded.</span>:<>
      <div className="saved-spot-fish-group" data-testid={`text-saved-spot-linked-fish-${location.id}`}>
        <strong>Logged on this spot</strong>
        {loggedFish.length?<div className="saved-spot-fish-list">{loggedFish.map(item=><span className="saved-spot-fish-pill" key={item.speciesId}>{item.speciesName} · {fishLabel(item.count)}</span>)}</div>:<span>No catches marked with this spot yet.</span>}
      </div>
      <div className="saved-spot-fish-group saved-spot-nearby-fish" data-testid={`text-saved-spot-nearby-fish-${location.id}`}>
        <strong>Other fish within {radiusMeters} m</strong>
        {nearbyFish.length?<div className="saved-spot-fish-list">{nearbyFish.map(item=><span className="saved-spot-fish-pill" key={item.speciesId}>{item.speciesName} · {fishLabel(item.count)}</span>)}</div>:<span>No other catches logged nearby yet.</span>}
      </div>
    </>}
  </div>;
}
function MapSurface({catches,savedLocations=[],compact=false,onPick,selectedPin,focusPoint,selectedLocationIcon,spotCatches,spotCatchesLoading=false,spotCatchesError=false,showSpotFishSummary=false,spotCatchRadiusMeters=defaultSavedSpotRadiusMeters}:{catches:CatchRecord[];savedLocations?:SavedLocationRecord[];compact?:boolean;onPick?:(lat:number,lng:number)=>void;selectedPin?:MapPin;focusPoint?:MapPin;selectedLocationIcon?:LocationIconName;spotCatches?:CatchRecord[];spotCatchesLoading?:boolean;spotCatchesError?:boolean;showSpotFishSummary?:boolean;spotCatchRadiusMeters?:number}) {
  const focus=focusPoint??selectedPin;
  const center:[number,number]=focus?[focus.lat,focus.lng]:[37.073,-79.604];
  return <div className={`map-surface ${compact?"map-compact":""}`} aria-label={onPick?"Map to choose a catch location":"Smith Mountain Lake catch map"} data-testid="map-canvas">
    <MapContainer center={center} zoom={selectedPin?13:11} scrollWheelZoom className="map-leaflet">
      <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"/>
      <MapFocus focusPoint={focus}/>
      {onPick&&<MapClickHandler onPick={onPick}/>}
      {catches.map(c=>c.latitude!=null&&c.longitude!=null?<Marker key={c.id} position={[c.latitude,c.longitude]} icon={fishMapIcon} alt={`Fish catch: ${catchLabel(c)}`} title={`Catch: ${catchLabel(c)} · ${c.anglerName}`} eventHandlers={onPick?{click:()=>onPick(c.latitude!,c.longitude!)}:undefined}><Popup><strong>{catchLabel(c)}</strong>{c.quantity>1&&<> · {fishLabel(c.quantity)}</>}<br/>{c.anglerName}<br/><a href={`${basePath}/catch/${c.id}`}>View catch</a></Popup></Marker>:null)}
      {savedLocations.map(location=><Marker key={`${location.id}:${location.updatedAt}`} position={[location.latitude,location.longitude]} icon={savedLocationMapIcon(location.icon)} alt={`${locationIconLabel(location.icon)}: ${location.name}`} title={`${locationIconLabel(location.icon)}: ${location.name}`} eventHandlers={onPick?{click:()=>onPick(location.latitude,location.longitude)}:undefined}><Popup><strong>{location.name}</strong><br/><small>{locationIconLabel(location.icon)}</small>{location.notes&&<><br/>{location.notes}</>}<br/><small>{location.latitude.toFixed(4)}°, {location.longitude.toFixed(4)}°</small>{showSpotFishSummary&&<SavedSpotFishSummary location={location} catches={spotCatches??catches} radiusMeters={spotCatchRadiusMeters} loading={spotCatchesLoading} error={spotCatchesError}/>}</Popup></Marker>)}
      {selectedPin&&<Marker position={[selectedPin.lat,selectedPin.lng]} icon={selectedLocationIcon?savedLocationMapIcon(selectedLocationIcon,true):selectedFishMapIcon} alt="Selected location" title="Selected location" zIndexOffset={1000}><Popup>{selectedLocationIcon?`${locationIconLabel(selectedLocationIcon)} · selected spot`:"Selected catch location"}</Popup></Marker>}
    </MapContainer>
    {onPick&&<div className="map-prompt"><Crosshair size={15}/> Tap to place a pin · drag to explore</div>}
  </div>;
}
function EmptyCatches({showAction=true}:{showAction?:boolean}) {return <div className="empty-inline"><div className="empty-icon"><Fish/></div><div><h3>Nothing logged yet</h3><p>The best stories start with a first catch.</p></div>{showAction&&<Button href="/catch/new"><Plus size={16}/> Log first catch</Button>}</div>;}
function CatchList({catches}:{catches:CatchRecord[]}) {const timeZone=useUserTimeZone();return <div className="catch-list">{catches.map(c=><Link className="catch-row" key={c.id} href={`/catch/${c.id}`} data-testid={`catch-row-${c.id}`}><div className="catch-avatar"><Fish size={18}/></div><div className="catch-main"><strong>{catchLabel(c)}</strong><span>{c.anglerName} · {accountDate(c.caughtAt,timeZone)}{c.savedLocationName?` · at ${c.savedLocationName}`:""}</span></div><div className="catch-measure">{c.weightLb!=null?<><strong>{c.weightLb} lb</strong><span>{c.lengthIn!=null?`${c.lengthIn} in`: "weight"}</span></>:<span>{c.lengthIn!=null?`${c.lengthIn} in`:"—"}</span>}</div><ChevronRight size={17}/></Link>)}</div>;}

const catchPageSize=200;
function useCatchPages(filters:{speciesId?:string;anglerUserId?:string;savedLocationId?:string;search?:string;onDate?:string;timeZone?:string;timeOfDay?:ListCatchesParams["timeOfDay"];startTime?:string;endTime?:string},groupId?:string,enabled=true) {
  const filterKey=JSON.stringify({groupId:groupId??"no-group",...filters});
  const [pagination,setPagination]=useState({filterKey:"",pageCount:1});
  const pageCount=pagination.filterKey===filterKey?pagination.pageCount:1;
  const firstParams={...filters,limit:catchPageSize,offset:0};
  const first=useListCatches(firstParams,{query:{queryKey:[...getListCatchesQueryKey(firstParams),groupId??"no-group"],enabled:!!groupId&&enabled,...catchHistoryRefreshOptions()}});
  const morePages=useQueries({queries:Array.from({length:Math.max(0,pageCount-1)},(_,index)=>{
    const params={...filters,limit:catchPageSize,offset:(index+1)*catchPageSize};
    return getListCatchesQueryOptions(params,{query:{queryKey:[...getListCatchesQueryKey(params),groupId??"no-group"],enabled:!!groupId&&enabled,...catchHistoryRefreshOptions()}});
  })});
  const pageResults=[first,...morePages];
  const contiguousPages=[];
  for(const page of pageResults){if(!page.data)break;contiguousPages.push(page.data)}
  const catches=contiguousPages.flatMap(page=>page.catches);
  const total=first.data?.total??0;
  const hasMore=catches.length<total;
  const hasMoreError=morePages.some(page=>page.isError);
  const loadMore=()=>setPagination({filterKey,pageCount:pageCount+1});
  const retryMore=()=>{void Promise.all(morePages.filter(page=>page.isError).map(page=>page.refetch()))};
  return {first,catches,total,totalFish:first.data?.totalFish??0,hasMore,hasMoreError,isFetchingMore:morePages.some(page=>page.isFetching),loadMore,retryMore};
}

function CatchPageStatus({loaded,total,hasMore,hasError,isFetching,onLoadMore,onRetry}:{loaded:number;total:number;hasMore:boolean;hasError:boolean;isFetching:boolean;onLoadMore:()=>void;onRetry:()=>void}) {
  return <div className="catch-page-controls" aria-live="polite">
    <span>{loaded} of {total} matching {total===1?"catch log":"catch logs"} loaded{!hasMore&&!hasError?". All matching catch logs are loaded.":"."}</span>
    {hasError?<Button variant="outline" onClick={onRetry} disabled={isFetching}><RefreshCw size={15} className={isFetching?"spin":""}/> Retry older catches</Button>:hasMore?<Button variant="outline" onClick={onLoadMore} disabled={isFetching}>{isFetching?<><RefreshCw size={15} className="spin"/> Loading older catches…</>:<>Load older catches <ArrowDown size={15}/></>}</Button>:null}
  </div>;
}

function MapPage() {
  const [locationIcon,setLocationIcon]=useState<LocationIconName>("pin");
  const [filter,setFilter]=useState("");const [anglerFilter,setAnglerFilter]=useState("");const [pickingSpot,setPickingSpot]=useState(false);const [selectedPin,setSelectedPin]=useState<MapPin>();const [focusPoint,setFocusPoint]=useState<MapPin>();const [name,setName]=useState("");const [notes,setNotes]=useState("");const [editing,setEditing]=useState<SavedLocationRecord|null>(null);
  const [timeMode,setTimeMode]=useState<"any"|"preset"|"custom">("any");const [timePreset,setTimePreset]=useState<NonNullable<ListCatchesParams["timeOfDay"]>>("dawn");const [startTime,setStartTime]=useState("04:00");const [endTime,setEndTime]=useState("07:00");const timeZone=useUserTimeZone();
  const savedSpotRadius=useSavedSpotRadius();
  const species=useListSpecies({query:{queryKey:getListSpeciesQueryKey()}});const locations=useListSavedLocations();const me=useGetMe();const group=useGetCurrentGroup();const selectedAngler=group.data?.members.some(member=>member.userId===anglerFilter)?anglerFilter:"";
  const customTimeValid=/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(startTime)&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(endTime)&&startTime!==endTime;const timeFilterReady=timeMode!=="custom"||customTimeValid;
  const timeParams=useMemo<Pick<ListCatchesParams,"timeOfDay"|"startTime"|"endTime"|"timeZone">>(()=>timeMode==="preset"?{timeOfDay:timePreset,timeZone}:timeMode==="custom"&&customTimeValid?{startTime,endTime,timeZone}:{},[timeMode,timePreset,startTime,endTime,customTimeValid,timeZone]);
  const filters=useMemo(()=>({...filter?{speciesId:filter}:{},...selectedAngler?{anglerUserId:selectedAngler}:{},...timeParams}),[filter,selectedAngler,timeParams]);const q=useCatchPages(filters,group.data?.id,timeFilterReady);
  const spotParams={limit:200};const spotCatchQueryKey=[...getListCatchesQueryKey(spotParams),group.data?.id??"no-group"] as const;const spotCatchFirstPage=useListCatches(spotParams,{query:{queryKey:spotCatchQueryKey,enabled:!!group.data?.id,...savedSpotCatchRefreshOptions()}});const spotCatchMorePages=useQueries({queries:Array.from({length:Math.max(0,Math.ceil((spotCatchFirstPage.data?.total??0)/200)-1)},(_,index)=>{const pageParams={limit:200,offset:(index+1)*200};return getListCatchesQueryOptions(pageParams,{query:{queryKey:[...getListCatchesQueryKey(pageParams),group.data?.id??"no-group"],enabled:!!group.data?.id,...savedSpotCatchRefreshOptions()}})})});const spotCatchRecords=useMemo(()=>[...(spotCatchFirstPage.data?.catches??[]),...spotCatchMorePages.flatMap(page=>page.data?.catches??[])],[spotCatchFirstPage.data?.catches,spotCatchMorePages]);const spotCatchLoading=spotCatchFirstPage.isLoading||spotCatchMorePages.some(page=>page.isLoading);const spotCatchError=spotCatchFirstPage.isError||spotCatchMorePages.some(page=>page.isError);const create=useCreateSavedLocation();const update=useUpdateSavedLocation();const remove=useDeleteSavedLocation();
  const canManage=(location:SavedLocationRecord)=>location.createdByUserId===me.data?.user.id||(!!group.data?.role&&group.data.role!=="member");
  const beginSave=()=>{setEditing(null);setName("");setNotes("");setLocationIcon("pin");setSelectedPin(undefined);setFocusPoint(undefined);setPickingSpot(true)};
  const beginEdit=(location:SavedLocationRecord)=>{setEditing(location);setName(location.name);setNotes(location.notes??"");setLocationIcon(location.icon??"pin");const pin={lat:location.latitude,lng:location.longitude};setSelectedPin(pin);setFocusPoint(pin);setPickingSpot(true);window.scrollTo({top:0,behavior:"smooth"})};
  const cancelLocationForm=()=>{setPickingSpot(false);setEditing(null);setSelectedPin(undefined)};
  const saveLocation=(event:FormEvent)=>{event.preventDefault();if(!selectedPin||name.trim().length<2)return;const data={name:name.trim(),notes:notes.trim()||null,icon:locationIcon,latitude:selectedPin.lat,longitude:selectedPin.lng};const onSuccess=async()=>{await queryClient.invalidateQueries({queryKey:getListSavedLocationsQueryKey()});setPickingSpot(false);setEditing(null);setSelectedPin(undefined);setName("");setNotes("");setLocationIcon("pin")};if(editing)update.mutate({locationId:editing.id,data},{onSuccess});else create.mutate({data},{onSuccess})};
  const deleteLocation=(location:SavedLocationRecord)=>{if(!window.confirm(`Remove “${location.name}” from this group’s saved spots?`))return;remove.mutate({locationId:location.id},{onSuccess:async()=>{await queryClient.invalidateQueries({queryKey:getListSavedLocationsQueryKey()})}})};
  const isSaving=create.isPending||update.isPending;
  return <Shell title="Lake map"><PageHeader kicker="THE NEXT SEASON · YOUR GROUP’S WATER" title="The catch map" description="See the catches and save the fishing spots your crew wants to find again." action={<div className="map-page-actions"><Button variant="outline" onClick={beginSave}><MapPin size={17}/> Save a spot</Button><Button href="/catch/new"><Plus size={18}/> Log a catch</Button></div>}/>
       <div className="filter-bar"><div className="filter-label"><SlidersHorizontal size={17}/> Map catches</div><label className="select-wrap"><span className="sr-only">Filter by species</span><select value={filter} onChange={e=>setFilter(e.target.value)} data-testid="select-map-species"><option value="">All species</option>{species.data?.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select><ChevronDown size={15}/></label><label className="select-wrap"><span className="sr-only">Filter by angler</span><select value={selectedAngler} onChange={e=>setAnglerFilter(e.target.value)} data-testid="select-map-angler"><option value="">All anglers</option>{group.data?.members.map(member=><option key={member.userId} value={member.userId}>{member.displayName}</option>)}</select><ChevronDown size={15}/></label><span className="filter-count">{!timeFilterReady?"Choose a valid time range":q.first.data?`${q.totalFish} fish in matching logs`:"—"}</span></div>
       <div className="stats-time-filter map-time-filter">
         <label className="field"><span>Time of day</span><select value={timeMode} onChange={e=>setTimeMode(e.target.value as typeof timeMode)} data-testid="select-map-time-mode"><option value="any">Any time</option><option value="preset">Preset window</option><option value="custom">Custom local time</option></select></label>
         {timeMode==="preset"?<label className="field"><span>Fishing window</span><select value={timePreset} onChange={e=>setTimePreset(e.target.value as typeof timePreset)} data-testid="select-map-time-preset"><option value="dawn">Dawn · 04:00–07:00</option><option value="morning">Morning · 07:00–11:00</option><option value="midday">Midday · 11:00–15:00</option><option value="afternoon">Afternoon · 15:00–19:00</option><option value="night">Night · 19:00–04:00</option></select></label>:timeMode==="custom"?<div className="stats-custom-times"><label className="field"><span>From</span><input type="time" value={startTime} onChange={e=>setStartTime(e.target.value)} data-testid="input-map-start-time"/></label><label className="field"><span>Until</span><input type="time" value={endTime} onChange={e=>setEndTime(e.target.value)} data-testid="input-map-end-time"/></label>{!customTimeValid&&<p className="field-error" role="alert" data-testid="text-map-time-error">Choose two different valid local times.</p>}</div>:null}
         <p className="stats-time-zone">Times use your saved zone: {timeZone.replaceAll("_"," ")}. Custom ranges may cross midnight.</p>
       </div>
       {!timeFilterReady&&<Notice>Choose two different valid local times to filter catch pins. Saved-spot pins remain visible.</Notice>}
     {group.isLoading||(timeFilterReady&&q.first.isLoading)?<div className="map-loading"><span/><span/><span/></div>:timeFilterReady&&q.first.isError?<ErrorState retry={()=>q.first.refetch()}/>:<><div className="large-map-wrap"><MapSurface catches={timeFilterReady?q.catches:[]} spotCatches={spotCatchRecords} spotCatchesLoading={spotCatchLoading} spotCatchesError={spotCatchError} showSpotFishSummary spotCatchRadiusMeters={savedSpotRadius.radiusMeters} savedLocations={locations.data??[]} selectedPin={selectedPin} selectedLocationIcon={pickingSpot?locationIcon:undefined} focusPoint={focusPoint} onPick={pickingSpot?(lat,lng)=>{const pin={lat,lng};setSelectedPin(pin);setFocusPoint(pin)}:undefined}/><div className="map-key"><span><Fish size={17}/> Group catch</span><span><LocationIcon value="pin" decorative/> Saved fishing spot</span><span><MapPin size={15}/> Tap a pin to see details</span><span>{timeFilterReady?`${fishCount(q.catches.filter(c=>c.latitude!=null&&c.longitude!=null))} fish plotted from ${q.catches.length} of ${q.total} matching catch logs`:"Set a valid time range to show catch pins"}</span></div></div>{timeFilterReady&&<CatchPageStatus loaded={q.catches.length} total={q.total} hasMore={q.hasMore} hasError={q.hasMoreError} isFetching={q.isFetchingMore} onLoadMore={q.loadMore} onRetry={q.retryMore}/>}</>}
    {pickingSpot&&<form className="saved-location-form" onSubmit={saveLocation}>
      <div className="saved-location-form-copy"><div className="kicker">{editing?"EDIT SAVED SPOT":"SAVE A FISHING SPOT"}</div><h2>{editing?"Update this spot":"Give this spot a name"}</h2><p>{selectedPin?`${selectedPin.lat.toFixed(5)}°, ${selectedPin.lng.toFixed(5)}° selected`:"Click the map to drop a pin, then name the spot."}</p></div>
      <div className="saved-location-fields"><label className="field"><span>Spot name</span><input required minLength={2} maxLength={80} value={name} onChange={e=>setName(e.target.value)} placeholder="e.g. Cedar Point" data-testid="input-saved-location-name"/></label><label className="field"><span>Notes <small>optional</small></span><input maxLength={500} value={notes} onChange={e=>setNotes(e.target.value)} placeholder="How to find it, what works here…" data-testid="input-saved-location-notes"/></label>
        <LocationIconPicker value={locationIcon} onChange={setLocationIcon} disabled={isSaving}/>
      </div>
      <div className="saved-location-form-actions"><Button type="button" variant="outline" onClick={cancelLocationForm}>Cancel</Button><Button type="submit" disabled={!selectedPin||name.trim().length<2||isSaving}>{isSaving?<><RefreshCw className="spin"/> Saving</>:<><Check size={17}/>{editing?"Save changes":"Save spot"}</>}</Button></div>{(create.isError||update.isError)&&<p className="location-error" role="alert">This spot couldn’t be saved. Check your connection and try again.</p>}
    </form>}
    <section className="saved-locations-section"><div className="saved-locations-heading"><div><div className="kicker">KEEP THESE SPOTS CLOSE</div><h2>Saved fishing spots</h2></div><div className="saved-locations-controls"><label className="saved-spot-radius-control" htmlFor="input-saved-spot-radius"><span>Nearby radius</span><span className="saved-spot-radius-input"><input id="input-saved-spot-radius" type="number" min="1" max={maxSavedSpotRadiusMeters} step="1" value={savedSpotRadius.radiusInput} onChange={event=>savedSpotRadius.setInput(event.target.value)} onBlur={savedSpotRadius.commitInput} aria-label="Radius for nearby catch summaries around saved spots in meters" aria-describedby="saved-spot-radius-help" data-testid="input-saved-spot-radius"/><small>m</small></span></label><span id="saved-spot-radius-help" className="sr-only">Applies to nearby catch summaries for every saved spot. Saved on this device.</span><span>{locations.data?.length??0} {locations.data?.length===1?"spot":"spots"}</span></div></div>{locations.isLoading?<LoadingRows/>:locations.isError?<ErrorState retry={()=>locations.refetch()}/>:locations.data?.length?<div className="saved-location-list">{locations.data.map(location=><article className="saved-location-row" key={location.id}>
       <div className="saved-location-icon"><LocationIcon value={location.icon}/></div><div className="saved-location-copy"><strong>{location.name}</strong><span>{location.latitude.toFixed(4)}°, {location.longitude.toFixed(4)}°{location.notes?` · ${location.notes}`:""}</span><SavedSpotFishSummary location={location} catches={spotCatchRecords} radiusMeters={savedSpotRadius.radiusMeters} loading={spotCatchLoading} error={spotCatchError}/></div>
      <button type="button" className="location-list-action" onClick={()=>{const pin={lat:location.latitude,lng:location.longitude};setFocusPoint(pin);setSelectedPin(undefined)}}>Show on map</button>
      {canManage(location)&&<button type="button" className="member-remove" aria-label={`Edit ${location.name}`} title={`Edit ${location.name}`} onClick={()=>beginEdit(location)}><Pencil size={15}/></button>}{canManage(location)&&<button type="button" className="member-remove" aria-label={`Remove ${location.name}`} title={`Remove ${location.name}`} disabled={remove.isPending} onClick={()=>deleteLocation(location)}><Trash2 size={15}/></button>}
    </article>)}</div>:<div className="saved-location-empty"><MapPin size={20}/><span>No saved spots yet. Choose one on the map so your group can find it again.</span><Button variant="outline" onClick={beginSave}>Save your first spot</Button></div>}{remove.isError&&<p className="location-error" role="alert">This spot couldn’t be removed. Check your group permissions and try again.</p>}</section>
  </Shell>;
}

function CatchForm({initial,onSave,saveLabel,loading,catchId,groupId}:{initial?:CatchDraft;onSave:(draft:CatchDraft)=>void;saveLabel:string;loading:boolean;catchId?:string;groupId?:string}) {
  const timeZone=useUserTimeZone();const [timeError,setTimeError]=useState("");
  const species=useListSpecies({query:{queryKey:getListSpeciesQueryKey()}});const savedLocations=useListSavedLocations();const [draft,setDraft]=useState<CatchDraft>(()=>{if(initial)return initial;let saved:Partial<CatchDraft>|null=null;try{if(groupId)saved=JSON.parse(localStorage.getItem(catchDraftStorageKey(groupId))||"null")}catch{}return {...blankDraft,caughtAt:localDateTimeValue(new Date(),timeZone),...saved,timeZone:saved?.timeZone??timeZone}});
  const [uploading,setUploading]=useState(false);const [removingPhoto,setRemovingPhoto]=useState(false);const [photoPreviewUrl,setPhotoPreviewUrl]=useState<string|null>(null);const [photoError,setPhotoError]=useState("");const [mapExpanded,setMapExpanded]=useState(false);const [locating,setLocating]=useState(false);const [locationError,setLocationError]=useState("");const requestUpload=useRequestUploadUrl();const deleteUploadedPhoto=useDeleteUploadedPhoto();
  useEffect(()=>{if(!initial&&groupId)localStorage.setItem(catchDraftStorageKey(groupId),JSON.stringify(draft))},[draft,initial,groupId]);
  useEffect(()=>()=>{if(photoPreviewUrl)URL.revokeObjectURL(photoPreviewUrl)},[photoPreviewUrl]);
  const set=(key:keyof CatchDraft,value:string|boolean)=>setDraft(d=>({...d,[key]:value}));
  const selectedPin=draft.latitude&&draft.longitude?{lat:Number(draft.latitude),lng:Number(draft.longitude)}:undefined;
  const setPin=(lat:number,lng:number,savedLocationId="")=>{setDraft(d=>({...d,latitude:lat.toFixed(6),longitude:lng.toFixed(6),savedLocationId}));setLocationError("")};
  const useCurrentLocation=()=>{setLocationError("");if(!navigator.geolocation){setLocationError("Location isn’t available in this browser. You can still choose a spot on the map.");return;}setLocating(true);navigator.geolocation.getCurrentPosition(position=>{setPin(position.coords.latitude,position.coords.longitude);setLocating(false)},error=>{const message=error.code===1?"Location permission was denied. You can still choose a spot on the map.":error.code===3?"Couldn’t get your location in time. You can still choose a spot on the map.":"Your location is unavailable. You can still choose a spot on the map.";setLocationError(message);setLocating(false)},{enableHighAccuracy:true,timeout:12000,maximumAge:30000})};
  const onFile=async(file?:File)=>{if(!file)return;setPhotoError("");if(file.size>10485760){setPhotoError("Choose a photo under 10 MB.");return;}if(!["image/jpeg","image/png","image/webp","image/heic"].includes(file.type)){setPhotoError("Use a JPEG, PNG, WebP, or HEIC photo.");return;}setUploading(true);const previewUrl=URL.createObjectURL(file);try{const response=await requestUpload.mutateAsync({data:{name:file.name,size:file.size,contentType:file.type as "image/jpeg"|"image/png"|"image/webp"|"image/heic"}});const put=await fetch(response.uploadURL,{method:"PUT",headers:{"Content-Type":file.type},body:file});if(!put.ok)throw new Error("Upload didn’t finish");set("photoPath",response.objectPath);setPhotoPreviewUrl(previewUrl)}catch{URL.revokeObjectURL(previewUrl);setPhotoError("Photo upload failed. Try again when you have signal.");}finally{setUploading(false)}};
  const removePhoto=async()=>{if(!draft.photoPath)return;setPhotoError("");setRemovingPhoto(true);try{await deleteUploadedPhoto.mutateAsync({data:{objectPath:draft.photoPath,...(catchId&&draft.photoPath===initial?.photoPath?{catchId}:{})}});set("photoPath","");setPhotoPreviewUrl(null);if(catchId)await queryClient.invalidateQueries({queryKey:getGetCatchQueryKey(catchId)})}catch{setPhotoError("Couldn’t remove the photo. Try again.");}finally{setRemovingPhoto(false)}};
  const submit=(e:FormEvent)=>{e.preventDefault();if(!draft.speciesId)return;setTimeError("");try{localDateTimeToIso(draft.caughtAt,draft.timeZone??timeZone)}catch(error){setTimeError((error as Error).message);return}onSave(draft)};
  const savedLocationOptions=savedLocations.data??[];
  return <form className="catch-form" onSubmit={submit}>
    <div className="form-section"><div className="form-section-head"><span className="form-step">01</span><div><h2>The catch</h2><p>Start with what you landed.</p></div></div>
      <label className="field"><span>Species <b>Required</b></span><select required value={draft.speciesId} onChange={e=>set("speciesId",e.target.value)} data-testid="select-catch-species"><option value="">Choose a species</option>{species.data?.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label className="field catch-quantity-field"><span>Number of this fish</span><input required type="number" min="1" max="1000" step="1" value={draft.quantity} onChange={e=>{const quantity=e.target.value;setDraft(d=>({...d,quantity,...(Number(quantity)>1?{weightLb:"",lengthIn:"",girthIn:""}:{})}))}} data-testid="input-catch-quantity"/><small>Use one log for a quick count of the same species at this spot.</small></label>
      <div className="field-grid"><label className="field"><span>Angler</span><input value="Me" disabled aria-label="Angler is signed-in user"/></label><label className="field"><span>Date & time</span><input type="datetime-local" required value={draft.caughtAt} onChange={e=>{set("caughtAt",e.target.value);setTimeError("")}} data-testid="input-caught-at"/><small>{draft.timeZone??timeZone} · repeated fall-back times use their first occurrence</small></label></div>
      {timeError&&<p className="field-error" role="alert">{timeError}</p>}
      {Number(draft.quantity)>1?<p className="catch-batch-note" role="note">Batch logs save a fish count without individual measurements. Log a fish separately to record its weight or length.</p>:<div className="field-grid three"><label className="field"><span>Weight <small>lb</small></span><input type="number" min="0" step=".1" placeholder="0.0" value={draft.weightLb} onChange={e=>set("weightLb",e.target.value)} data-testid="input-weight"/></label><label className="field"><span>Length <small>in</small></span><input type="number" min="0" step=".1" placeholder="0.0" value={draft.lengthIn} onChange={e=>set("lengthIn",e.target.value)} data-testid="input-length"/></label><label className="field"><span>Girth <small>in</small></span><input type="number" min="0" step=".1" placeholder="0.0" value={draft.girthIn} onChange={e=>set("girthIn",e.target.value)} data-testid="input-girth"/></label></div>}
      <label className="release-toggle"><input type="checkbox" checked={draft.catchAndRelease} onChange={e=>set("catchAndRelease",e.target.checked)}/><span className="toggle-visual"/><span><strong>Catch & release</strong><small>Returned safely to the lake</small></span></label>
    </div>
    <div className="form-section"><div className="form-section-head"><span className="form-step">02</span><div><h2>Where it happened</h2><p>Drop a pin if you remember the spot.</p></div></div>
       {savedLocationOptions.length>0&&<label className="field saved-location-picker"><span>Use a saved fishing spot</span><select value={draft.savedLocationId??""} onChange={e=>{const location=savedLocationOptions.find(item=>item.id===e.target.value);if(location)setPin(location.latitude,location.longitude,location.id);else set("savedLocationId","")}} data-testid="select-saved-location"><option value="">Choose a saved spot</option>{savedLocationOptions.map(location=><option key={location.id} value={location.id}>{location.name}</option>)}</select></label>}
       <div className="map-location-actions"><button type="button" className="location-button" onClick={useCurrentLocation} disabled={locating} data-testid="button-use-current-location">{locating?<RefreshCw size={15} className="spin"/>:<LocateFixed size={15}/>} {locating?"Finding your location…":"Use my location"}</button><span>Or choose a spot on the map.</span></div>
      {locationError&&<p className="location-error" role="status" data-testid="text-location-error">{locationError}</p>}
       <MapSurface catches={[]} savedLocations={savedLocations.data??[]} selectedPin={selectedPin} onPick={setPin}/>
       <div className="coordinates-row"><MapPin size={16}/>{selectedPin?<><span>{selectedPin.lat.toFixed(4)}°, {selectedPin.lng.toFixed(4)}°</span><button type="button" onClick={()=>{set("latitude","");set("longitude","");set("savedLocationId","")}}>Clear pin</button></>:<span>No spot marked yet</span>}<button type="button" className="map-open-button" onClick={()=>setMapExpanded(true)} data-testid="button-open-map"><Expand size={14}/> Open map</button></div>
      {mapExpanded&&<div className="map-dialog-backdrop"><section className="map-dialog" role="dialog" aria-modal="true" aria-labelledby="map-dialog-title">
        <header className="map-dialog-header"><div><div className="kicker">SMITH MOUNTAIN LAKE</div><h2 id="map-dialog-title">Choose your spot</h2></div><button type="button" className="map-dialog-close" onClick={()=>setMapExpanded(false)} aria-label="Close map"><X size={20}/></button></header>
         <MapSurface catches={[]} savedLocations={savedLocations.data??[]} selectedPin={selectedPin} onPick={setPin}/>
        <footer className="map-dialog-footer"><span>{selectedPin?`${selectedPin.lat.toFixed(4)}°, ${selectedPin.lng.toFixed(4)}°`:"Tap the map to place a pin, then drag or zoom to explore."}</span><button type="button" className="map-use-button" onClick={()=>setMapExpanded(false)}>{selectedPin?"Use this spot":"Done"}</button></footer>
      </section></div>}
    </div>
    <div className="form-section"><div className="form-section-head"><span className="form-step">03</span><div><h2>The details</h2><p>The little things make the story.</p></div></div>
      <div className="field-grid"><label className="field"><span>Bait or lure</span><input maxLength={160} placeholder="e.g. green pumpkin jig" value={draft.baitOrLure} onChange={e=>set("baitOrLure",e.target.value)} data-testid="input-bait"/></label><label className="field"><span>Technique</span><input maxLength={160} placeholder="e.g. slow-rolled near points" value={draft.technique} onChange={e=>set("technique",e.target.value)} data-testid="input-technique"/></label></div>
      <label className="field"><span>Notes</span><textarea maxLength={4000} rows={4} placeholder="Weather, company, the one that got away..." value={draft.notes} onChange={e=>set("notes",e.target.value)} data-testid="input-notes"/></label>
      {draft.photoPath?<div className="photo-added-card">{(photoPreviewUrl||catchId)&&<img className="photo-added-preview" src={photoPreviewUrl||imageUrl(draft.photoPath)} alt="Selected catch"/>}<div className="photo-added-copy"><strong>Photo added</strong><small>{catchId?"Stored with this catch":"Ready to save with this catch"}</small></div><button type="button" className="photo-remove-button" onClick={()=>void removePhoto()} disabled={removingPhoto||uploading} data-testid="button-remove-photo">{removingPhoto?<RefreshCw size={15} className="spin"/>:<Trash2 size={15}/>} {removingPhoto?"Removing…":"Remove photo"}</button></div>:<label className="photo-picker"><input type="file" accept="image/jpeg,image/png,image/webp,image/heic" onChange={e=>void onFile(e.target.files?.[0])} disabled={uploading||removingPhoto} data-testid="input-photo"/><span className="photo-icon">{uploading?<RefreshCw className="spin"/>:<ImagePlus/>}</span><span><strong>{uploading?"Saving your photo…":"Add a photo"}</strong><small>JPEG, PNG, WebP or HEIC · max 10 MB</small></span><Camera size={18}/></label>}{photoError&&<p className="field-error">{photoError}</p>}
    </div>
    <div className="form-submit"><span><ShieldCheck size={16}/> Shared privately with your group</span><Button type="submit" disabled={loading||!draft.speciesId||uploading}>{loading?<><RefreshCw className="spin"/> Saving catch</>:<><Check size={18}/>{saveLabel}</>}</Button></div>
  </form>;
}
function CatchNew() {
  const [location,setLocation]=useLocation();const create=useCreateCatch();const {data:me}=useGetMe();const group=useGetCurrentGroup();const catchSuccess=createCatchMutationSuccessCallbacks(queryClient);const [hasLegacyDraft,setHasLegacyDraft]=useState(false);
  useEffect(()=>{quarantineLegacyCatchDraft(localStorage);setHasLegacyDraft(hasUnassignedLegacyCatchDraft(localStorage))},[]);
  const save=(d:CatchDraft)=>{const groupId=group.data?.id;if(!groupId)return;create.mutate({data:{quantity:Number(d.quantity),speciesId:d.speciesId,anglerUserId:me?.user.id??"",caughtAt:localDateTimeToIso(d.caughtAt,d.timeZone??Intl.DateTimeFormat().resolvedOptions().timeZone),latitude:d.latitude?Number(d.latitude):null,longitude:d.longitude?Number(d.longitude):null,savedLocationId:d.savedLocationId||null,weightLb:d.weightLb?Number(d.weightLb):null,lengthIn:d.lengthIn?Number(d.lengthIn):null,girthIn:d.girthIn?Number(d.girthIn):null,baitOrLure:d.baitOrLure||null,technique:d.technique||null,notes:d.notes||null,catchAndRelease:d.catchAndRelease,photoPath:d.photoPath||null}},{onSuccess:catchSuccess.create<{id:string}>(async c=>{localStorage.removeItem(catchDraftStorageKey(groupId));setLocation(`/catch/${c.id}`)})})};
  return <Shell title="Log a catch"><Link href="/map" className="back-link"><ArrowLeft size={16}/> Back to the lake</Link><PageHeader kicker="THE QUICK LOG" title="Log a catch" description="A few details now. A story for later."/>{hasLegacyDraft&&<Notice>An older catch draft has no crew recorded. It has been kept separate and won’t be loaded into this crew.</Notice>}<div className="quick-entry-layout"><div className="quick-form-card">{group.data?.id?<CatchForm key={group.data.id} groupId={group.data.id} onSave={save} saveLabel="Save catch" loading={create.isPending}/>:<Notice kind={group.isError?"error":"info"}>{group.isError?"Couldn’t confirm your active crew. Try again before logging a catch.":"Loading your crew…"}</Notice>}</div><aside className="entry-aside"><div className="aside-quote"><span>“</span><p>The best catches are the ones you can still argue about years later.</p><small>KEEP THE DETAILS</small></div><div className="aside-note"><ShieldCheck/><div><strong>Just for your crew</strong><p>Your catches and locations are only shared with your group.</p></div></div><div className="aside-note"><Waves/><div><strong>Low signal? No problem.</strong><p>Your unfinished log stays saved on this device until you’re ready.</p></div></div></aside></div>{create.isError&&<Notice kind="error">Catch didn’t save. Your draft is safe—check your connection and try again.</Notice>}</Shell>;
}

function HistoryPage() {
  const [speciesId,setSpeciesId]=useState("");const [angler,setAngler]=useState("");const [spotId,setSpotId]=useState("");const [term,setTerm]=useState("");
  const [view,setView]=useState<"list"|"calendar">("list");
  const timeZone=useUserTimeZone();
  const todayParts=new Intl.DateTimeFormat("en-CA",{timeZone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
  const today=`${todayParts.find(part=>part.type==="year")?.value}-${todayParts.find(part=>part.type==="month")?.value}-${todayParts.find(part=>part.type==="day")?.value}`;
  const [month,setMonth]=useState(`${today.slice(0,7)}-01`);
  const [selectedDate,setSelectedDate]=useState("");
  const [debouncedTerm,setDebouncedTerm]=useState("");
  useEffect(()=>{
    if(!term.trim()){setDebouncedTerm("");return}
    const timeout=window.setTimeout(()=>setDebouncedTerm(term.trim()),300);
    return ()=>window.clearTimeout(timeout);
  },[term]);
  const activeSearch=term.trim()?debouncedTerm:"";
  const searchPending=term.trim()!==activeSearch;
  const locations=useListSavedLocations();const selectedSpotId=locations.data?.some(location=>location.id===spotId)?spotId:"";
  const filters=useMemo(()=>({...speciesId?{speciesId}:{},...angler?{anglerUserId:angler}:{},...selectedSpotId?{savedLocationId:selectedSpotId}:{},...activeSearch?{search:activeSearch}:{},...selectedDate?{onDate:selectedDate}:{}}),[speciesId,angler,selectedSpotId,activeSearch,selectedDate]);
  const people=useGetCurrentGroup();const q=useCatchPages(filters,people.data?.id);const species=useListSpecies({query:{queryKey:getListSpeciesQueryKey()}});
  const monthDate=new Date(`${month}T12:00:00Z`);
  const monthStart=new Date(Date.UTC(monthDate.getUTCFullYear(),monthDate.getUTCMonth(),1));
  const monthEnd=new Date(Date.UTC(monthDate.getUTCFullYear(),monthDate.getUTCMonth()+1,0));
  const dateString=(date:Date)=>date.toISOString().slice(0,10);
  const timelineParams={fromDate:dateString(monthStart),toDate:dateString(monthEnd),timeZone,...speciesId?{speciesId}:{},...angler?{anglerUserId:angler}:{},...selectedSpotId?{savedLocationId:selectedSpotId}:{},...activeSearch?{search:activeSearch}:{}};
  const calendarTimeline=useGetCatchTimeline(timelineParams,{query:{queryKey:[...getGetCatchTimelineQueryKey(timelineParams),people.data?.id??"no-group"],enabled:view==="calendar"&&!!people.data?.id}});
  const counts=new Map((calendarTimeline.data?.points??[]).map(point=>[point.date,point.count]));
  const firstWeekday=monthStart.getUTCDay();
  const monthDays=monthEnd.getUTCDate();
  const calendarCells=Array.from({length:Math.ceil((firstWeekday+monthDays)/7)*7},(_,index)=>index-firstWeekday+1);
  const changeMonth=(delta:number)=>{setSelectedDate("");setMonth(dateString(new Date(Date.UTC(monthDate.getUTCFullYear(),monthDate.getUTCMonth()+delta,1))))};
  const prettyMonth=new Intl.DateTimeFormat("en-US",{month:"long",year:"numeric",timeZone:"UTC"}).format(monthDate);
  const rows=q.catches;
  return <Shell title="Catch history" showLogActions={false}><PageHeader kicker="YOUR GROUP’S LOGBOOK" title="Catch history" description="A running record of days spent on the water." action={<Button href="/catch/new"><Plus size={18}/> Log a catch</Button>}/><HistorySectionTabs active="catches"/>
     <div className="history-toolbar"><label className="search-field"><Search size={17}/><input aria-label="Search catches, anglers, notes, and saved spots" placeholder="Search catches, anglers, notes…" value={term} maxLength={200} onChange={e=>setTerm(e.target.value)} data-testid="input-catch-search"/>{term&&<button onClick={()=>setTerm("")} aria-label="Clear search" data-testid="button-clear-history-search"><X size={15}/></button>}</label><span className="sr-only" aria-live="polite">{searchPending?"Search results will update when typing pauses.":""}</span><label className="select-wrap"><select value={speciesId} onChange={e=>setSpeciesId(e.target.value)} data-testid="select-history-species"><option value="">All species</option>{species.data?.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select><ChevronDown size={15}/></label><label className="select-wrap"><select value={angler} onChange={e=>setAngler(e.target.value)} data-testid="select-history-angler"><option value="">All anglers</option>{people.data?.members?.map(m=><option key={m.userId} value={m.userId}>{m.displayName}</option>)}</select><ChevronDown size={15}/></label><label className="select-wrap saved-spot-history-filter"><span className="filter-select-label">Spot</span><select value={selectedSpotId} onChange={e=>setSpotId(e.target.value)} aria-label="Filter catches by saved spot" data-testid="select-history-spot"><option value="">All catches</option>{locations.data?.map(location=><option key={location.id} value={location.id}>{location.name}</option>)}</select><ChevronDown size={15}/></label></div>
     <div className="history-view-switch" role="group" aria-label="Catch history view"><button type="button" className={view==="list"?"active":""} aria-pressed={view==="list"} onClick={()=>setView("list")} data-testid="button-history-list-view"><History size={15}/> List</button><button type="button" className={view==="calendar"?"active":""} aria-pressed={view==="calendar"} onClick={()=>setView("calendar")} data-testid="button-history-calendar-view"><CalendarDays size={15}/> Calendar</button></div>
     {view==="calendar"&&<section className="catch-calendar" aria-label="Catch calendar">
       <div className="calendar-heading"><div><div className="kicker">YOUR DAYS ON THE WATER</div><h2>{prettyMonth}</h2><p>Daily fish totals · {timeZone.replaceAll("_"," ")}</p></div><div className="calendar-nav"><button type="button" aria-label="Previous month" onClick={()=>changeMonth(-1)} data-testid="button-calendar-previous"><ArrowLeft size={16}/></button><button type="button" aria-label="Next month" onClick={()=>changeMonth(1)} data-testid="button-calendar-next"><ArrowRight size={16}/></button></div></div>
        {people.isLoading?<div className="calendar-loading" role="status">Loading your group…</div>:people.isError||!people.data?.id?<div className="calendar-loading" role="alert">Couldn’t load your group. <button type="button" className="account-link" onClick={()=>void people.refetch()} data-testid="button-calendar-retry-group">Try again</button></div>:calendarTimeline.isLoading?<div className="calendar-loading" role="status">Loading days from the logbook…</div>:calendarTimeline.isError?<div className="calendar-loading" role="alert">Couldn’t load this month. <button type="button" className="account-link" onClick={()=>void calendarTimeline.refetch()} data-testid="button-calendar-retry">Try again</button></div>:<>
         <div className="calendar-grid" role="grid" aria-label={prettyMonth}>{["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].map(day=><div className="calendar-weekday" role="columnheader" key={day}>{day}</div>)}{calendarCells.map((day,index)=>{const valid=day>=1&&day<=monthDays;const date=valid?`${month.slice(0,7)}-${String(day).padStart(2,"0")}`:"";const total=counts.get(date)??0;return <div className={`calendar-cell ${valid?"":"calendar-cell-empty"}`} role="gridcell" key={index}>{valid&&<button type="button" className={`calendar-day ${selectedDate===date?"selected":""} ${total?"has-catches":""}`} aria-pressed={selectedDate===date} aria-label={`${prettyMonth.split(" ")[0]} ${day}${total?`, ${total} fish logged`:", no fish logged"}`} onClick={()=>setSelectedDate(selectedDate===date?"":date)} data-testid={`button-calendar-day-${date}`}><span>{day}</span>{total>0&&<small>{total} {total===1?"fish":"fish"}</small>}</button>}</div>})}</div>
         <div className="calendar-legend"><span><i/> Day with catches</span><span>Counts show individual fish</span></div>
       </>}
       {selectedDate&&<div className="calendar-selected-day" aria-live="polite" data-testid="text-calendar-selected-date"><span>{new Intl.DateTimeFormat("en-US",{timeZone:"UTC",weekday:"long",month:"long",day:"numeric"}).format(new Date(`${selectedDate}T12:00:00Z`))}</span><strong>{counts.get(selectedDate)??0} fish</strong><button type="button" onClick={()=>setSelectedDate("")} data-testid="button-clear-calendar-date">Clear day</button></div>}
       {selectedDate&&(q.first.isLoading?<LoadingRows/>:q.first.isError?<ErrorState retry={()=>q.first.refetch()}/>:<div className="history-card calendar-day-catches"><div className="history-count"><span>{q.totalFish} fish · {q.total} matching {q.total===1?"catch log":"catch logs"}</span><span>Newest first <ArrowDown size={14}/></span></div>{rows.length?<CatchList catches={rows}/>:<div className="empty-inline"><div className="empty-icon"><Fish/></div><div><h3>No catches on this day</h3><p>Try another day or clear the selection.</p></div></div>}<CatchPageStatus loaded={q.catches.length} total={q.total} hasMore={q.hasMore} hasError={q.hasMoreError} isFetching={q.isFetchingMore} onLoadMore={q.loadMore} onRetry={q.retryMore}/></div>)}
     </section>}
     {view==="list"&&(q.first.isLoading||people.isLoading?<LoadingRows/>:q.first.isError?<ErrorState retry={()=>q.first.refetch()}/>:<div className="history-card"><div className="history-count"><span>{selectedDate?`${selectedDate} · `:""}{q.totalFish} fish · {q.total} matching {q.total===1?"catch log":"catch logs"} · {q.catches.length} loaded</span><span>{selectedDate&&<button type="button" className="history-clear-date" onClick={()=>setSelectedDate("")} data-testid="button-clear-history-date">Clear date</button>}Newest first <ArrowDown size={14}/></span></div>{rows.length?<CatchList catches={rows}/>:<div className="empty-inline"><div className="empty-icon"><Fish/></div><div><h3>{selectedDate?"No catches on this day":"No matching catches"}</h3><p>{selectedDate?"Choose another day or clear the date to return to the full log.":"Try a different species, angler, spot, or search."}</p></div></div>}<CatchPageStatus loaded={q.catches.length} total={q.total} hasMore={q.hasMore} hasError={q.hasMoreError} isFetching={q.isFetchingMore} onLoadMore={q.loadMore} onRetry={q.retryMore}/></div>)}
  </Shell>;
}

function HistorySectionTabs({active}:{active:"catches"|"stats"}) {
  return <nav className="history-tabs" aria-label="Catch history sections">
    <Link href="/history" className={`history-tab ${active==="catches"?"history-tab-active":""}`} aria-current={active==="catches"?"page":undefined} data-testid="tab-all-catches"><History size={15}/> All catches</Link>
    <Link href="/history/stats" className={`history-tab ${active==="stats"?"history-tab-active":""}`} aria-current={active==="stats"?"page":undefined} data-testid="tab-catch-stats"><BarChart3 size={15}/> Stats</Link>
  </nav>;
}

function CatchDetail({id}:{id:string}) {
  const timeZone=useUserTimeZone();const formatDate=(value:string)=>accountDate(value,timeZone);
  const [location,setLocation]=useLocation();const q=useGetCatch(id);const group=useGetCurrentGroup();const update=useUpdateCatch();const del=useDeleteCatch();const split=useSplitCatchBatch();const [editing,setEditing]=useState(false);const [confirm,setConfirm]=useState(false);const [splitOpen,setSplitOpen]=useState(false);const [splitFish,setSplitFish]=useState<SplitFishDraft[]>([emptySplitFish()]);const [splitError,setSplitError]=useState("");const [splitNotice,setSplitNotice]=useState("");const catchSuccess=createCatchMutationSuccessCallbacks(queryClient);
  if(q.isLoading)return <Shell title="Catch details"><div className="detail-skeleton"><i/><i/><i/></div></Shell>;
  if(q.isError||!q.data)return <Shell title="Catch details"><ErrorState retry={()=>q.refetch()}/></Shell>;
  const c=q.data as CatchRecord;
  const canDeleteCatch=group.data?.role==="owner"||group.data?.role==="admin";
  const initial:CatchDraft={quantity:String(c.quantity),speciesId:c.speciesId,caughtAt:localDateTimeValue(c.caughtAt,timeZone),timeZone,latitude:c.latitude?.toString()??"",longitude:c.longitude?.toString()??"",savedLocationId:c.savedLocationId??"",weightLb:c.weightLb?.toString()??"",lengthIn:c.lengthIn?.toString()??"",girthIn:c.girthIn?.toString()??"",baitOrLure:c.baitOrLure??"",technique:c.technique??"",notes:c.notes??"",catchAndRelease:c.catchAndRelease??false,photoPath:c.photoPath??""};
  const save=(d:CatchDraft)=>update.mutate({catchId:id,data:{quantity:Number(d.quantity),speciesId:d.speciesId,caughtAt:localDateTimeToIso(d.caughtAt,d.timeZone??timeZone,c.caughtAt),latitude:d.latitude?Number(d.latitude):null,longitude:d.longitude?Number(d.longitude):null,savedLocationId:d.savedLocationId||null,weightLb:d.weightLb?Number(d.weightLb):null,lengthIn:d.lengthIn?Number(d.lengthIn):null,girthIn:d.girthIn?Number(d.girthIn):null,baitOrLure:d.baitOrLure||null,technique:d.technique||null,notes:d.notes||null,catchAndRelease:d.catchAndRelease,photoPath:d.photoPath||null}},{onSuccess:catchSuccess.edit(id,()=>setEditing(false))});
  const submitSplit=(event:FormEvent<HTMLFormElement>)=>{event.preventDefault();setSplitError("");split.mutate({catchId:id,data:{fish:splitFish.map(fish=>({...(fish.weightLb?{weightLb:Number(fish.weightLb)}:{}),...(fish.lengthIn?{lengthIn:Number(fish.lengthIn)}:{}),...(fish.girthIn?{girthIn:Number(fish.girthIn)}:{})}))}},{onSuccess:catchSuccess.split<{splitCatches:unknown[];remainingQuantity:number}>(id,async result=>{setSplitOpen(false);setSplitFish([emptySplitFish()]);setSplitNotice(`${result.splitCatches.length} fish split into individual logs${result.remainingQuantity?`; ${result.remainingQuantity} remain in this batch.`:"."}`);if(result.remainingQuantity===0)setLocation("/history")}),onError:()=>setSplitError("Couldn’t split this batch. Check the number of fish remaining and try again.")})};
  const updateSplitFish=(index:number,key:keyof SplitFishDraft,value:string)=>setSplitFish(items=>items.map((fish,i)=>i===index?{...fish,[key]:value}:fish));
   return <Shell title="Catch details"><Link href="/history" className="back-link"><ArrowLeft size={16}/> All catches</Link>{editing?<><PageHeader kicker="EDIT CATCH" title="Update the details" description="Your changes will be shared with the group."/><div className="quick-form-card detail-edit"><CatchForm catchId={id} initial={initial} onSave={save} saveLabel="Save changes" loading={update.isPending}/></div></>:<>{splitNotice&&<Notice kind="success">{splitNotice}</Notice>}<div className="detail-hero"><div className="detail-species-icon"><Fish size={34}/></div><div><div className="kicker">A CATCH WORTH KEEPING</div><h1>{catchLabel(c)}</h1><p>{c.quantity>1&&`${fishLabel(c.quantity)} · `}{c.anglerName} · {formatDate(c.caughtAt)}</p></div><div className="detail-buttons">{c.quantity>1&&<Button variant="outline" onClick={()=>{setSplitError("");setSplitFish([emptySplitFish()]);setSplitOpen(true)}}><Fish size={16}/> Split batch</Button>}<Button variant="outline" onClick={()=>setEditing(true)}><Pencil size={16}/> Edit</Button>{canDeleteCatch&&<Button variant="quiet" onClick={()=>setConfirm(true)}><Trash2 size={16}/> Delete</Button>}{group.data&&!canDeleteCatch&&<small className="catch-delete-role-note">Only group admins and owners can delete catches.</small>}</div></div>
      {c.photoPath&&<img className="catch-photo" src={imageUrl(c.photoPath)} alt={`${c.speciesName} catch`}/>}
       <div className="detail-grid"><section className="detail-card"><div className="kicker">THE MEASUREMENTS</div>{c.quantity>1?<p>Individual measurements weren’t recorded for this batch of {fishLabel(c.quantity)}.</p>:<div className="measurement-grid"><div><Weight/><strong>{valueOrDash(c.weightLb,"lb")}</strong><span>Weight</span></div><div><Ruler/><strong>{valueOrDash(c.lengthIn,"in")}</strong><span>Length</span></div><div><Gauge/><strong>{valueOrDash(c.girthIn,"in")}</strong><span>Girth</span></div></div>}</section><section className="detail-card detail-story"><div className="kicker">THE STORY</div><p>{c.notes||"No notes added. Sometimes the catch says it all."}</p><div className="story-facts">{c.baitOrLure&&<span><b>On</b>{c.baitOrLure}</span>}{c.technique&&<span><b>Technique</b>{c.technique}</span>}{c.catchAndRelease&&<span><b>Released</b>Back to the lake</span>}</div></section></div>
      {c.latitude!=null&&c.longitude!=null&&<div className="detail-map"><div className="kicker">WHERE IT HAPPENED</div><MapSurface catches={[c]}/></div>}
      {splitOpen&&<div className="modal-backdrop"><form className="confirm-modal split-modal" onSubmit={submitSplit}><div className="confirm-icon"><Fish/></div><h2>Split fish from this batch</h2><p>Add one row for each fish you want to move into an individual log. Measurements are optional, and the remaining batch keeps its spot, trip details, and count.</p><div className="split-fish-list">{splitFish.map((fish,index)=><fieldset className="split-fish-row" key={index}><legend>Fish {index+1}</legend><label className="field"><span>Weight <small>lb</small></span><input type="number" min="0" max="2000" step=".1" value={fish.weightLb} onChange={event=>updateSplitFish(index,"weightLb",event.target.value)} data-testid={`split-weight-${index}`}/></label><label className="field"><span>Length <small>in</small></span><input type="number" min="0" max="1000" step=".1" value={fish.lengthIn} onChange={event=>updateSplitFish(index,"lengthIn",event.target.value)} data-testid={`split-length-${index}`}/></label><label className="field"><span>Girth <small>in</small></span><input type="number" min="0" max="1000" step=".1" value={fish.girthIn} onChange={event=>updateSplitFish(index,"girthIn",event.target.value)} data-testid={`split-girth-${index}`}/></label>{splitFish.length>1&&<button type="button" className="member-remove" aria-label={`Remove fish ${index+1}`} onClick={()=>setSplitFish(items=>items.filter((_,i)=>i!==index))}><X size={15}/></button>}</fieldset>)}</div>{splitFish.length<c.quantity&&<Button type="button" variant="outline" onClick={()=>setSplitFish(items=>[...items,emptySplitFish()])}><Plus size={15}/> Add another fish</Button>}{splitError&&<p className="field-error" role="alert">{splitError}</p>}<div className="split-actions"><Button type="button" variant="outline" onClick={()=>setSplitOpen(false)}>Cancel</Button><Button type="submit" disabled={split.isPending}>{split.isPending?<><RefreshCw className="spin"/> Splitting…</>:<>Split {splitFish.length} fish</>}</Button></div></form></div>}
        {confirm&&canDeleteCatch&&<div className="modal-backdrop"><div className="confirm-modal"><div className="confirm-icon"><Trash2/></div><h2>Delete this catch?</h2><p>This removes {fishLabel(c.quantity)} from your group’s logbook. To change the count instead, edit this log. This can’t be undone.</p><div><Button variant="outline" onClick={()=>setConfirm(false)}>Keep catch</Button><Button variant="danger" disabled={del.isPending} onClick={()=>del.mutate({catchId:id},{onSuccess:catchSuccess.delete(id,()=>setLocation("/history"))})}>{del.isPending?"Deleting…":"Delete catch"}</Button></div></div></div>}
    </>}</Shell>;
}

function StatsPage() {
  const [angler,setAngler]=useState("");
  const [spotId,setSpotId]=useState("");
  const [speciesId,setSpeciesId]=useState("");
  const [timeMode,setTimeMode]=useState<"any"|"preset"|"custom">("any");
  const [preset,setPreset]=useState<"dawn"|"morning"|"midday"|"afternoon"|"night">("dawn");
  const [startTime,setStartTime]=useState("04:00");
  const [endTime,setEndTime]=useState("07:00");
  const timeZone=useUserTimeZone();
  const group=useGetCurrentGroup();
  const savedLocations=useListSavedLocations();
  const species=useListSpecies({query:{queryKey:getListSpeciesQueryKey()}});
  const selectedAngler=group.data?.members.some(member=>member.userId===angler)?angler:"";
  const selectedSpotId=savedLocations.data?.some(location=>location.id===spotId)?spotId:"";
  const selectedSpeciesId=species.data?.some(item=>item.id===speciesId)?speciesId:"";
  const selectedAnglerName=group.data?.members.find(member=>member.userId===selectedAngler)?.displayName;
  const selectedSpotName=savedLocations.data?.find(location=>location.id===selectedSpotId)?.name;
  const selectedSpeciesName=species.data?.find(item=>item.id===selectedSpeciesId)?.name;
  const filterLabel=[selectedAnglerName,selectedSpeciesName,selectedSpotName].filter(Boolean).join(" · ");
  const customValid=/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(startTime)&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(endTime)&&startTime!==endTime;
  const timeFilterReady=timeMode!=="custom"||customValid;
  const timeParams:Pick<GetSummaryParams,"timeOfDay"|"startTime"|"endTime">=timeMode==="preset"?{timeOfDay:preset}:timeMode==="custom"&&customValid?{startTime,endTime}:{};
  const summaryParams={timeZone,...(selectedAngler?{anglerUserId:selectedAngler}:{}),...(selectedSpotId?{savedLocationId:selectedSpotId}:{}),...(selectedSpeciesId?{speciesId:selectedSpeciesId}:{}),...timeParams};
  const q=useGetSummary(summaryParams,{query:{queryKey:[...getGetSummaryQueryKey(summaryParams),group.data?.id??"no-group",timeMode,startTime,endTime],enabled:timeFilterReady&&!!group.data?.id}});
  if(group.isLoading||(timeFilterReady&&q.isLoading))return <Shell title="Catch history"><PageHeader kicker="THE SEASON IN NUMBERS" title="Catch stats" description="Trends and standout catches from your crew."/><HistorySectionTabs active="stats"/><LoadingRows/></Shell>;
  if(group.isError||!group.data)return <Shell title="Catch history"><PageHeader kicker="THE SEASON IN NUMBERS" title="Catch stats" description="Trends and standout catches from your crew."/><HistorySectionTabs active="stats"/><ErrorState retry={()=>group.refetch()}/></Shell>;
  if(timeFilterReady&&q.isError)return <Shell title="Catch history"><PageHeader kicker="THE SEASON IN NUMBERS" title="Catch stats" description="Trends and standout catches from your crew."/><HistorySectionTabs active="stats"/><ErrorState retry={()=>q.refetch()}/></Shell>;
  const s=q.data;const biggest=s?.heaviestCatch,longest=s?.longestCatch;
  return <Shell title="Catch history"><PageHeader kicker="THE SEASON IN NUMBERS" title="Catch stats" description="Trends and standout catches from your crew."/><HistorySectionTabs active="stats"/>
    <div className="stats-filters">
      <div className="stats-filter-stack">
        <label className="field"><span>Angler</span><select value={selectedAngler} onChange={e=>setAngler(e.target.value)} data-testid="select-stats-angler"><option value="">All anglers</option>{group.data?.members.map(member=><option key={member.userId} value={member.userId}>{member.displayName}</option>)}</select></label>
        <label className="field"><span>Fish species</span><select value={selectedSpeciesId} onChange={e=>setSpeciesId(e.target.value)} data-testid="select-stats-species"><option value="">All species</option>{species.data?.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      </div>
      <label className="field stats-saved-spot-filter"><span>Saved spot</span><select value={selectedSpotId} onChange={e=>setSpotId(e.target.value)} data-testid="select-stats-spot"><option value="">All catches</option>{savedLocations.data?.map(location=><option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
      <div className="stats-time-filter">
        <label className="field"><span>Time of day</span><select value={timeMode} onChange={e=>setTimeMode(e.target.value as typeof timeMode)} data-testid="select-stats-time-mode"><option value="any">Any time</option><option value="preset">Preset window</option><option value="custom">Custom local time</option></select></label>
        {timeMode==="preset"?<label className="field"><span>Fishing window</span><select value={preset} onChange={e=>setPreset(e.target.value as typeof preset)} data-testid="select-stats-time-preset"><option value="dawn">Dawn · 04:00–07:00</option><option value="morning">Morning · 07:00–11:00</option><option value="midday">Midday · 11:00–15:00</option><option value="afternoon">Afternoon · 15:00–19:00</option><option value="night">Night · 19:00–04:00</option></select></label>:timeMode==="custom"?<div className="stats-custom-times"><label className="field"><span>From</span><input type="time" value={startTime} onChange={e=>setStartTime(e.target.value)} data-testid="input-stats-start-time"/></label><label className="field"><span>Until</span><input type="time" value={endTime} onChange={e=>setEndTime(e.target.value)} data-testid="input-stats-end-time"/></label>{!customValid&&<p className="field-error" role="alert" data-testid="text-stats-time-error">Choose two different valid local times.</p>}</div>:null}
        <p className="stats-time-zone">Times use your saved zone: {timeZone.replaceAll("_"," ")}. Custom ranges may cross midnight.</p>
      </div>
    </div>
    {!timeFilterReady?<div className="notice notice-info" role="status" data-testid="text-stats-time-filter-required">Enter two different valid times to view stats for that custom range.</div>:<>
      <section className="stats-hero"><div><div className="kicker">{[filterLabel,timeMode==="preset"?`${preset} window`:timeMode==="custom"?`${startTime}–${endTime}`:""].filter(Boolean).join(" · ").toUpperCase()||"ALL TOGETHER, SO FAR"}</div><strong>{s?.totalCatches??0}</strong><span>fish in the logbook</span></div><div className="stats-hero-side"><div><Users/><strong>{s?.anglerCount??0}</strong><span>anglers</span></div><div><Fish/><strong>{s?.speciesCount??0}</strong><span>species</span></div></div></section>
      <CatchTimeline groupId={group.data.id} anglerUserId={selectedAngler||undefined} savedLocationId={selectedSpotId||undefined} speciesId={selectedSpeciesId||undefined} speciesName={selectedSpeciesName} timeOfDay={timeParams.timeOfDay} startTime={timeParams.startTime} endTime={timeParams.endTime} timeZone={timeZone}/>
      <div className="stats-cards"><article className="metric-card"><div className="metric-icon"><Weight/></div><div className="kicker">AVERAGE WEIGHT</div><strong>{s?.measuredWeightAverageLb!=null?`${s.measuredWeightAverageLb.toFixed(1)} lb`:"—"}</strong><span>of measured catches</span></article><article className="metric-card"><div className="metric-icon metric-ochre"><Ruler/></div><div className="kicker">AVERAGE LENGTH</div><strong>{s?.measuredLengthAverageIn!=null?`${s.measuredLengthAverageIn.toFixed(1)} in`:"—"}</strong><span>of measured catches</span></article><article className="metric-card"><div className="metric-icon metric-rust"><Anchor/></div><div className="kicker">{selectedAngler?"ANGLER’S FISH":"YOUR FISH"}</div><strong>{s?.personalCatchCount??0}</strong><span>{selectedAngler?selectedAnglerName:"logged by you"}</span></article></div>
      <div className="record-grid"><RecordCard label="HEAVIEST CATCH" data={biggest} icon={<Weight/>}/><RecordCard label="LONGEST CATCH" data={longest} icon={<Ruler/>}/></div>
      <section className="species-section"><div className="panel-head"><div><div className="kicker">SPECIES IN THE LOG</div><h2>What’s been biting</h2></div></div><SpeciesBreakdown totals={s?.speciesTotals??[]}/></section>
    </>}
  </Shell>;
}
function RecordCard({label,data,icon}:{label:string;data?:CatchRecord|null;icon:ReactNode}) {const timeZone=useUserTimeZone();return <div className="record-card"><div className="record-head"><span>{label}</span>{icon}</div>{data?<><strong>{data.speciesName}</strong><div className="record-value">{label.includes("HEAVIEST")?valueOrDash(data.weightLb,"lb"):valueOrDash(data.lengthIn,"in")}</div><span>{data.anglerName} · {accountDate(data.caughtAt,timeZone)}</span></>:<div className="record-empty">Your next record is out there.</div>}</div>;}
function SpeciesBreakdown({totals}:{totals:Array<{speciesId:string;speciesName:string;count:number}>}) {const max=totals[0]?.count??1;return totals.length?<div className="species-bars">{totals.slice(0,8).map(item=><div className="species-bar-row" key={item.speciesId}><span>{item.speciesName}</span><div><i style={{width:`${item.count/max*100}%`}}/></div><strong>{item.count}</strong></div>)}</div>:<EmptyCatches/>}

function GroupSetup() {
  const [mode,setMode]=useState<"create"|"join">("create");const [name,setName]=useState("");const [code,setCode]=useState("");const [err,setErr]=useState("");const [loc,setLoc]=useLocation();
  const {signOut}=useClerk();const {data:me}=useGetMe();const create=useCreateGroup();const join=useJoinGroup();
  const enterGroup=(id:string)=>{localStorage.setItem(activeGroupKey,id);queryClient.clear();setLoc("/map")};
  const submit=(e:FormEvent)=>{e.preventDefault();setErr("");if(mode==="create")create.mutate({data:{name:name.trim()}},{onSuccess:g=>enterGroup(g.id),onError:()=>setErr("Couldn’t create your group. Check the name and try again.")});else join.mutate({data:{inviteCode:code.trim()}},{onSuccess:g=>enterGroup(g.id),onError:()=>setErr("That code didn’t work. Check with the person who invited you.")})};
  return <div className="setup-page"><header><Brand/><div className="setup-account-actions" style={{display:"flex",alignItems:"center",gap:10,flexWrap:"wrap",justifyContent:"flex-end",flexShrink:1,minWidth:0}}><Link href={me?.groups?.length?"/groups":"/map"} className="back-link" style={{margin:0,whiteSpace:"nowrap"}}>{me?.groups?.length?"Back to your groups":"Back to the lake"}</Link><Link href="/account" className="back-link" data-testid="link-manage-account" style={{margin:0,whiteSpace:"nowrap"}}>Manage account</Link><button type="button" className="account-link" style={{display:"inline-flex",alignItems:"center",gap:5,margin:0,whiteSpace:"nowrap"}} data-testid="button-setup-sign-out" onClick={()=>void signOut({redirectUrl:`${basePath}/sign-in`}).catch(()=>setErr("Couldn’t sign out. Please try again."))}><LogOut size={14}/> Sign out</button></div></header><div className="setup-body"><div className="setup-illustration"><div className="setup-sun"/><div className="setup-wave w1"/><div className="setup-wave w2"/><Fish size={38}/></div><div className="kicker">YOUR PEOPLE, YOUR LOGBOOK</div><h1>Make room for<br/><em>the whole crew.</em></h1><p className="setup-description">Create a private group for the people you fish with, or join one that’s already on the water.</p><div className="setup-tabs"><button className={mode==="create"?"selected":""} onClick={()=>setMode("create")} data-testid="tab-create-group"><Plus size={16}/> Create a group</button><button className={mode==="join"?"selected":""} onClick={()=>setMode("join")} data-testid="tab-join-group"><Users size={16}/> Join a group</button></div><form className="setup-form" onSubmit={submit}>{mode==="create"?<label className="field"><span>Give your crew a name</span><input minLength={2} maxLength={80} required placeholder="e.g. The Saturday Crew" value={name} onChange={e=>setName(e.target.value)} data-testid="input-group-name"/></label>:<label className="field"><span>Invite code</span><input minLength={6} maxLength={32} required placeholder="Enter your crew’s code" value={code.toUpperCase()} onChange={e=>setCode(e.target.value.toUpperCase())} data-testid="input-invite-code"/></label>}
    {err&&<Notice kind="error">{err}</Notice>}<Button type="submit" disabled={create.isPending||join.isPending}>{create.isPending||join.isPending?<RefreshCw className="spin"/>:mode==="create"?<Plus size={17}/>:<ArrowRight size={17}/>} {mode==="create"?"Create my group":"Join this group"}</Button></form><div className="setup-privacy"><ShieldCheck size={17}/><span>Your logbook is private to your group. No public pins, no strangers.</span></div></div><footer>SMITH MOUNTAIN LAKE · VIRGINIA</footer></div>;
}
function GroupSetupGate() {const {isSignedIn,isLoaded}=useUser();if(!isLoaded)return <div className="auth-loading"><span/></div>;return isSignedIn?<><GroupMapRequirement/><GroupSetup/></>:<Redirect to="/sign-in"/>;}

function SettingsPage() {
  const timeZone=useUserTimeZone();const formatDate=(value:string)=>accountDate(value,timeZone);
  const q=useGetCurrentGroup({query:{refetchInterval:30000}});const me=useGetMe();const rotate=useRotateGroupInvite();const remove=useRemoveGroupMember();const [copied,setCopied]=useState(false);
  const copy=async()=>{if(!q.data?.inviteCode)return;await navigator.clipboard.writeText(q.data.inviteCode);setCopied(true);window.setTimeout(()=>setCopied(false),2000)};
  if(q.isLoading)return <Shell title="Group settings"><LoadingRows/></Shell>;
  if(q.isError||!q.data)return <Shell title="Group settings"><div className="settings-empty"><div className="empty-icon"><Users/></div><h2>You’re not in a group yet</h2><p>Create a crew logbook or join with an invite code.</p><Button href="/group/setup">Set up your group <ArrowRight size={16}/></Button></div></Shell>;
  const g=q.data;
  return <Shell title="Group settings"><PageHeader kicker="YOUR PRIVATE CREW" title="Group settings" description="The people and details behind this logbook." action={<Button href="/account" variant="outline">My account & invitations <ArrowRight size={16}/></Button>}/>
    <div className="settings-grid"><AccountCard/><section className="settings-card group-overview"><div className="settings-card-heading"><div className="settings-icon"><Users/></div><div><div className="kicker">THE LOGBOOK</div><h2>{g.name}</h2></div><span className="role-chip">{g.role}</span></div><div className="settings-detail"><span>Started</span><strong>{formatDate(g.createdAt)}</strong></div><div className="settings-detail"><span>Your role</span><strong>{g.role.charAt(0).toUpperCase()+g.role.slice(1)}</strong></div>{["owner","admin"].includes(g.role)?<RenameGroupForm key={g.id} groupId={g.id} groupName={g.name}/>:<p className="settings-footnote">Only the group owner and admins can change its name.</p>}<Button href="/group/setup" variant="outline">Create or join another group</Button></section>
      {["owner","admin"].includes(g.role)&&<section className="settings-card invite-card"><div className="settings-card-heading"><div className="settings-icon settings-icon-gold"><Share2/></div><div><div className="kicker">GROW THE CREW</div><h2>Invite someone</h2></div></div><p>Share this code with the people you fish with. It gives them access to your group logbook.</p><div className="invite-code">{g.inviteCode}</div><div className="invite-actions"><Button variant="outline" onClick={()=>void copy()}>{copied?<Check size={16}/>:<Copy size={16}/>} {copied?"Copied":"Copy code"}</Button><Button variant="quiet" disabled={rotate.isPending} onClick={()=>rotate.mutate(undefined,{onSuccess:async()=>{await queryClient.invalidateQueries({queryKey:getGetCurrentGroupQueryKey()})}})}><RefreshCw size={15}/> Rotate code</Button></div>{rotate.isError&&<Notice kind="error">Couldn’t rotate the code. Try again.</Notice>}</section>}
      <section className="settings-card members-card"><div className="settings-card-heading"><div className="settings-icon settings-icon-blue"><Users/></div><div><div className="kicker">AT THE DOCK</div><h2>{g.members.length} {g.members.length===1?"member":"members"}</h2></div></div><div className="member-list">{g.members.map(m=><div className="member-row" key={m.userId}><div className="member-initial">{m.displayName.split(" ").map(x=>x[0]).slice(0,2).join("").toUpperCase()}</div><div><strong>{m.displayName}</strong><span>Joined {formatDate(m.joinedAt)}</span></div><span className={`role-chip role-${m.role}`}>{m.role}</span>{["owner","admin"].includes(g.role)&&m.role!=="owner"&&m.userId!==me.data?.user.id&&<button type="button" className="member-remove" aria-label={`Remove ${m.displayName}`} title={`Remove ${m.displayName}`} disabled={remove.isPending} onClick={()=>{if(window.confirm(`Remove ${m.displayName} from this group? They will lose access to its catches and locations.`)){remove.mutate({memberId:m.userId},{onSuccess:async()=>{await queryClient.invalidateQueries({queryKey:getGetCurrentGroupQueryKey()});await queryClient.invalidateQueries({queryKey:getListCatchesQueryKey()})}})}}}><Trash2 size={15}/></button>}</div>)}</div>{remove.isError&&<Notice kind="error">Couldn’t remove that member. Check your group permissions and try again.</Notice>}</section>
      {["owner","admin"].includes(g.role)&&<section className="settings-card"><h2>Invite by email</h2><p>The recipient signs up or signs in, then accepts your invitation.</p><EmailInviteForm/></section>}
      {["owner","admin"].includes(g.role)&&<GroupInvitationList key={g.id} groupId={g.id}/>}
      {["owner","admin"].includes(g.role)&&<section className="settings-card"><h2>Member roles</h2>{g.members.filter(m=>m.role!=="owner"&&m.userId!==me.data?.user.id).map(m=><div className="settings-detail" key={m.userId}><span>{m.displayName}</span><MemberRoleControl memberId={m.userId} role={m.role}/></div>)}</section>}
      <GroupMembershipActions key={`membership:${g.id}`} group={g} userId={me.data?.user.id}/>
    </div><div className="settings-privacy"><ShieldCheck size={19}/><div><strong>Private by design</strong><p>Only group members can view catches, notes, and fishing locations.</p></div></div>
    {g.role==="owner"&&<DeleteGroupCard key={`${g.id}:${g.name}`} groupId={g.id} groupName={g.name}/>}
  </Shell>;
}

function AccountPage() {
  const {isLoaded,isSignedIn}=useUser();
  if(!isLoaded)return <div className="auth-loading">Loading account…</div>;
  if(!isSignedIn)return <Redirect to="/sign-in"/>;
  return <Shell title="My account"><PageHeader kicker="YOUR PROFILE" title="My account" description="Manage your account, fishing groups, and invitations."/><AccountCard/><MyGroupInvitations/><DeleteAccountCard/></Shell>;
}

function Protected({children}:{children:ReactNode}) {
  const {isSignedIn,isLoaded}=useUser();const me=useGetMe({query:{queryKey:getGetMeQueryKey(),enabled:isSignedIn}});
  if(!isLoaded||isSignedIn&&me.isLoading)return <div className="auth-loading"><div className="brand-mark"><Waves/></div><span/></div>;
  if(!isSignedIn)return <Redirect to="/sign-in"/>;
  if(me.isError)return <div className="auth-loading"><Notice kind="error">Couldn’t load your profile. Please refresh to try again.</Notice></div>;
  if(!me.data?.groups?.length)return <Redirect to="/group/setup"/>;
  return <>{children}</>;
}
function LoginPage({signup=false}:{signup?:boolean}) {
  const {isLoaded,isSignedIn}=useUser();
  const [pending]=useState(()=>resolvePendingInvitation(window.location.search,sessionStorage.getItem(pendingInvitationKey)));
  useEffect(()=>{if(pending)sessionStorage.setItem(pendingInvitationKey,pending);else if(new URLSearchParams(window.location.search).has("invite"))sessionStorage.removeItem(pendingInvitationKey)},[pending]);
  const context=pending?`?invite=${encodeURIComponent(pending)}`:"";
  const inviteRedirect=pending?`${basePath}/group/accept?token=${encodeURIComponent(pending)}`:undefined;
  if(isLoaded&&isSignedIn)return pending?<Redirect to={`/group/accept?token=${encodeURIComponent(pending)}`}/>:<Redirect to="/groups"/>;
  return <div className="auth-page"><div className="auth-side"><Brand inverse/><div className="auth-water"><div/><span>THE STORIES ARE BETTER<br/>WHEN THEY’RE SHARED.</span></div><p>For the ones who always say<br/>“one more cast.”</p></div>
    <div className="auth-form-side"><Link href="/" className="back-link"><ArrowLeft size={16}/> Back to the lake</Link>
      <p className="invitation-auth-notice" role="status">{pending?"You have a group invitation. Sign in or create an account with the email it was sent to. Your invitation code will be filled in automatically.":"The map is private to fishing groups. After signing in, join a group or create your own to view catches and saved locations."}</p>
      {signup?<SignUp routing="path" path={`${basePath}/sign-up`} signInUrl={`${basePath}/sign-in${context}`} forceRedirectUrl={inviteRedirect??`${basePath}/groups`}/>:<SignIn routing="path" path={`${basePath}/sign-in`} signUpUrl={`${basePath}/sign-up${context}`} forceRedirectUrl={inviteRedirect??`${basePath}/groups`}/>}
    </div>
  </div>;
}
function ClerkCacheInvalidator() {const {addListener}=useClerk();const cache=useQueryClient();const prev=useMemo(()=>({id:undefined as string|null|undefined}),[]);useEffect(()=>addListener(({user})=>{const id=user?.id??null;if(prev.id!==undefined&&prev.id!==id)cache.clear();prev.id=id}),[addListener,cache,prev]);return null;}
function ActiveGroupTabSync() {
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key === activeGroupKey) window.location.reload();
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);
  return null;
}
function AppRoutes() {
  return <RoutedErrorBoundary><Switch>
    <Route path="/sign-in/*?" component={()=> <LoginPage/>}/><Route path="/sign-up/*?" component={()=> <LoginPage signup/>}/>
    <Route path="/" component={Landing}/>
    <Route path="/groups" component={()=> <GroupSelectionPage/>}/>
    <Route path="/group/setup" component={()=> <GroupSetupGate/>}/>
    <Route path="/group/accept" component={AcceptInvitationPage}/>
    <Route path="/account-deleted" component={()=><div className="account-deleted-page"><Brand/><section className="settings-card"><div className="kicker">ACCOUNT DELETION</div><h1>Your account deletion is underway</h1><p>Your fishing records and memberships have been removed. Photo and sign-in cleanup finishes automatically, with retries if a service is temporarily unavailable.</p><p>A final photo cleanup runs after any existing upload links expire. You do not need to keep this page open.</p><Button href="/">Back to The Next Season Fishing</Button></section></div>}/>
    <Route path="/account" component={AccountPage}/>
    <Route path="/map" component={()=> <Protected><MapPage/></Protected>}/>
    <Route path="/catch/new" component={()=> <Protected><CatchNew/></Protected>}/>
    <Route path="/catch/:catchId">{p=><Protected><CatchDetail id={p.catchId}/></Protected>}</Route>
    <Route path="/history/stats" component={()=> <Protected><StatsPage/></Protected>}/>
    <Route path="/history" component={()=> <Protected><HistoryPage/></Protected>}/>
    <Route path="/stats" component={()=> <Redirect to="/history/stats"/>}/>
    <Route path="/settings" component={()=> <Protected><SettingsPage/></Protected>}/>
    <Route component={NotFound}/>
  </Switch></RoutedErrorBoundary>;
}
function ProviderRoutes() {
  const [,setLocation]=useLocation();
  const routerPush=(to:string)=>setLocation(stripBase(to));
  const routerReplace=(to:string)=>setLocation(stripBase(to),{replace:true});
  return <ClerkProvider publishableKey={clerkPubKey} proxyUrl={clerkProxyUrl} appearance={appearance} signInUrl={`${basePath}/sign-in`} signUpUrl={`${basePath}/sign-up`} localization={{signIn:{start:{title:"Welcome back to your season",subtitle:"Sign in to your crew’s fishing logbook"}},signUp:{start:{title:"Start your next season",subtitle:"Bring your fishing crew together"}}}} routerPush={routerPush} routerReplace={routerReplace}><ClerkCacheInvalidator/><UserTimeZoneProvider><AppRoutes/></UserTimeZoneProvider></ClerkProvider>;
}
function App() {
  return <QueryClientProvider client={queryClient}><TooltipProvider><WouterRouter base={basePath}><ActiveGroupTabSync/><ProviderRoutes/></WouterRouter><Toaster/></TooltipProvider></QueryClientProvider>;
}
export default App;
