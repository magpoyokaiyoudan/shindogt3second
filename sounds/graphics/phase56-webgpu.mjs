/* SHINDO GT3 experimental native WebGPU race renderer, r180.
 * Legacy simulation remains authoritative. No WebGL draw or readback in this path.
 * This is an incremental port: unsupported effects are counted, not claimed equivalent. */
import * as N from 'three/webgpu';
import * as tsl from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
const number=(v,d)=>Number.isFinite(v)?v:d;
const MAPS=['map','alphaMap','aoMap','lightMap','emissiveMap','roughnessMap','metalnessMap','normalMap','bumpMap','displacementMap','clearcoatMap','clearcoatRoughnessMap','clearcoatNormalMap','transmissionMap','thicknessMap'];
const PROPS=['opacity','transparent','depthTest','depthWrite','colorWrite','side','blending','blendSrc','blendDst','blendEquation','premultipliedAlpha','alphaTest','vertexColors','fog','wireframe','polygonOffset','polygonOffsetFactor','polygonOffsetUnits','roughness','metalness','clearcoat','clearcoatRoughness','emissiveIntensity','envMapIntensity','aoMapIntensity','lightMapIntensity','bumpScale','displacementScale','displacementBias','ior','transmission','thickness','size','sizeAttenuation','toneMapped','flatShading'];
const COLOR_PROPS=['color','emissive','specular','attenuationColor'];
export async function createPhase56(legacyCanvas, options={}) {
 if(!navigator.gpu||!window.isSecureContext)throw Error('WebGPU requires a supported HTTPS browser');
 const canvas=document.createElement('canvas');canvas.id='phase56Gpu';canvas.style.cssText='position:fixed;inset:0;width:100%;height:100%;display:none;pointer-events:none';legacyCanvas.parentNode.insertBefore(canvas,legacyCanvas.nextSibling);
 const r=new N.WebGPURenderer({canvas,antialias:!options.mobile,alpha:false,powerPreference:options.mobile?'low-power':'high-performance'});
 let disposed=false,active=false,epoch=0,shadowPasses=0,frames=0,unsupported=0,skipped=0,drawMs=0,lastSize='',lastEnv='',env=null,lastShadow=0,deviceLost=false;
 const scene=new N.Scene(),camera=new N.PerspectiveCamera(); const objects=new Map(),geometries=new Map(),materials=new Map(),textures=new Map(),attrs=new WeakMap();
 
 const snow=tsl.uniform(0),wet=tsl.uniform(0),wind=tsl.uniform(1),clock=tsl.uniform(0);
 const particleGeos=new Map();const missingShaders=new Set();
 const stats={particleQuads:0,backend:'WebGPU',drawCalls:0,triangles:0,cubeFaces:0,planarPasses:0,bloom:false};
 // One auxiliary scene pass at most per main frame. The planar target is shared by all roads.
 const probe=new N.WebGLCubeRenderTarget(options.mobile?128:256,{type:N.HalfFloatType,generateMipmaps:false,minFilter:N.LinearFilter,magFilter:N.LinearFilter,depthBuffer:true});
 const probeCam=new N.CubeCamera(.3,options.mobile?450:850,probe);
 let face=0,probeReady=false,lastCube=0,lastPlane=0,probeAnchor=new N.Vector3(),probeMode=0;
 const planeRT=new N.RenderTarget(64,64,{type:N.HalfFloatType,depthBuffer:true,minFilter:N.LinearFilter,magFilter:N.LinearFilter});
 const mirror=new N.PerspectiveCamera(),mirrorVP=tsl.uniform(new N.Matrix4()),planeOn=tsl.uniform(0);
 const dir=new N.Vector3(),up=new N.Vector3(),look=new N.Vector3();
 let lastBloomFrame=0;let lastPlaneSize='',lastProbeMode=-1,post=null,scenePass=null,bloomPass=null;
 const roadUV=tsl.Fn(()=>{const c=mirrorVP.mul(tsl.vec4(tsl.positionWorld,1));return tsl.vec2(c.x.div(c.w).mul(.5).add(.5),tsl.float(.5).sub(c.y.div(c.w).mul(.5)));})();
 const roadLight=tsl.texture(planeRT.texture,roadUV.clamp(0,1)).rgb;
 const roadMask=tsl.smoothstep(0,.04,roadUV.x).mul(tsl.smoothstep(0,.04,roadUV.y)).mul(tsl.smoothstep(0,.04,tsl.float(1).sub(roadUV.x))).mul(tsl.smoothstep(0,.04,tsl.float(1).sub(roadUV.y)));
 const fresnel=tsl.pow(tsl.float(1).sub(tsl.abs(tsl.dot(tsl.normalView,tsl.positionViewDirection))),3).mul(.55).add(.06);
 const roadMix=roadMask.mul(planeOn).mul(wet.clamp(0,1)).mul(fresnel);

 function copyColor(dst,src){if(dst&&src)dst.setRGB(src.r,src.g,src.b)}
 function getAttr(a){if(!a)return undefined;let q=attrs.get(a);const ver=a.isInterleavedBufferAttribute?a.data.version:a.version;
  if(!q||q.array!==(a.isInterleavedBufferAttribute?a.data.array:a.array)){
   let n;if(a.isInterleavedBufferAttribute){const d=a.data,b=new N.InterleavedBuffer(d.array,d.stride);b.setUsage(d.usage||N.StaticDrawUsage);n=new N.InterleavedBufferAttribute(b,a.itemSize,a.offset,a.normalized)}else{n=a.isInstancedBufferAttribute?new N.InstancedBufferAttribute(a.array,a.itemSize,a.normalized,a.meshPerAttribute):new N.BufferAttribute(a.array,a.itemSize,a.normalized);n.setUsage(a.usage||N.StaticDrawUsage)}
   q={n,version:ver,array:a.isInterleavedBufferAttribute?a.data.array:a.array};attrs.set(a,q);
  }else if(q.version!==ver){q.version=ver;if(q.n.isInterleavedBufferAttribute)q.n.data.needsUpdate=true;else q.n.needsUpdate=true}return q.n;
 }
 function getGeo(g){if(!g||!g.attributes?.position)return null;let q=geometries.get(g);if(!q){q={n:g.isInstancedBufferGeometry?new N.InstancedBufferGeometry():new N.BufferGeometry(),seen:epoch};geometries.set(g,q);for(const a of g.groups||[])q.n.addGroup(a.start,a.count,a.materialIndex);if(g.boundingSphere)q.n.boundingSphere=new N.Sphere(new N.Vector3().copy(g.boundingSphere.center),g.boundingSphere.radius);if(g.boundingBox)q.n.boundingBox=new N.Box3(new N.Vector3().copy(g.boundingBox.min),new N.Vector3().copy(g.boundingBox.max));}
  if(q.last===epoch)return q.n;q.seen=epoch;q.last=epoch;for(const [k,a] of Object.entries(g.attributes)){const n=getAttr(a);if(q.n.attributes[k]!==n)q.n.setAttribute(k,n)}if(g.index){const n=getAttr(g.index);if(q.n.index!==n)q.n.setIndex(n)}else if(q.n.index)q.n.setIndex(null);q.n.setDrawRange(g.drawRange.start,g.drawRange.count);if(g.isInstancedBufferGeometry)q.n.instanceCount=g.instanceCount??g.maxInstancedCount??Infinity;return q.n;
 }
 function getTex(t){if(!t||t.isRenderTargetTexture||t.isDepthTexture||t.isCubeTexture||!t.image||Array.isArray(t.image))return null;let q=textures.get(t);if(!q){let n;if(t.isDataTexture){if(!t.image.data)return null;n=new N.DataTexture(t.image.data,t.image.width,t.image.height,t.format,t.type)}else if(t.isCanvasTexture)n=new N.CanvasTexture(t.image);else n=new N.Texture(t.image);q={n,seen:epoch,version:-1};textures.set(t,q)}q.seen=epoch;const n=q.n;if(q.version!==t.version||n.image!==t.image){n.image=t.image;n.wrapS=t.wrapS;n.wrapT=t.wrapT;n.magFilter=t.magFilter;n.minFilter=t.minFilter;n.anisotropy=Math.min(t.anisotropy||1,8);n.flipY=t.flipY;n.generateMipmaps=t.generateMipmaps;n.premultiplyAlpha=t.premultiplyAlpha;n.unpackAlignment=t.unpackAlignment;n.colorSpace=t.encoding===3001?N.SRGBColorSpace:N.NoColorSpace;n.needsUpdate=true;q.version=t.version}n.offset.copy(t.offset);n.repeat.copy(t.repeat);n.center.copy(t.center);n.rotation=t.rotation;if(!t.matrixAutoUpdate){n.matrixAutoUpdate=false;n.matrix.copy(t.matrix)}return n;
 }
 function kind(m){if(m.isShaderMaterial){if(m.uniforms?.uC&&m.uniforms?.uV&&m.uniforms?.uHP)return 'rain';if(m.uniforms?.uPS&&m.uniforms?.uCol)return 'spray';if(m.uniforms?.uZ&&m.uniforms?.uSD)return 'sky';if(m.uniforms?.uFlat&&m.uniforms?.uNight&&m.uniforms?.uCol)return 'lamp';return 'shader';}if(m.isMeshPhysicalMaterial)return 'physical';if(m.isMeshStandardMaterial)return 'standard';if(m.isMeshLambertMaterial||m.isMeshPhongMaterial||m.isMeshToonMaterial)return 'standard';if(m.isPointsMaterial)return 'points';if(m.isSpriteMaterial)return 'sprite';if(m.isLineBasicMaterial||m.isLineDashedMaterial)return 'line';return 'basic'}
 function makeMat(m,k){let n;
  if(k==='physical')n=new N.MeshPhysicalNodeMaterial();else if(k==='standard')n=new N.MeshStandardNodeMaterial();else if(k==='lamp'){n=new N.MeshBasicNodeMaterial();const c=tsl.uniform(new N.Color()),a=tsl.uniform(0);const rad=tsl.uv().sub(.5).length().mul(2);const fall=tsl.float(1).sub(tsl.smoothstep(.55,1,rad));const glow=tsl.exp(rad.mul(rad).mul(m.uniforms.uFlat.value>.5?-3.4:-6)).mul(fall).mul(a);n.colorNode=c.mul(glow);n.userData.p57Lamp={c,a};}else if(k==='rain'){
   n=new N.MeshBasicNodeMaterial();const u={c:tsl.uniform(new N.Vector3()),v:tsl.uniform(new N.Vector3()),t:tsl.uniform(0),col:tsl.uniform(new N.Color()),a:tsl.uniform(0),density:tsl.uniform(1),hp:tsl.uniform(new N.Vector3()),hd:tsl.uniform(new N.Vector3(1,0,0)),hi:tsl.uniform(0)};
   const ofs=tsl.attribute('ofs','vec4'),B=tsl.vec3(17,11,17),sp=ofs.w.mul(5).add(10);
   const p=tsl.mod(ofs.xyz.mul(B).mul(2).sub(tsl.vec3(0,u.t.mul(sp),0)).sub(u.c).add(B),B.mul(2)).sub(B);
   const w=u.c.add(p),v=tsl.vec3(0,sp.negate(),0).sub(u.v.mul(.9)),vl=v.length(),d=v.div(vl.max(.001)),cd=w.sub(tsl.cameraPosition).length();
   const rt=tsl.cross(d,w.sub(tsl.cameraPosition).div(cd.max(.001))).add(tsl.vec3(.00001,0,0)).normalize().mul(cd.mul(.0016).add(.006));
   n.positionNode=w.add(rt.mul(tsl.positionLocal.x.mul(2))).add(d.mul(tsl.positionLocal.y.mul(vl.mul(.06).clamp(.5,2.6))));
   const hv=w.sub(u.hp),hd=hv.length(),hc=tsl.smoothstep(.78,.95,tsl.dot(hv.div(hd.max(.01)),u.hd)).mul(u.hi).div(hd.mul(hd).mul(.015).add(1));
   const fade=tsl.varying(tsl.float(1).sub(tsl.smoothstep(8,20,p.length())).mul(tsl.smoothstep(.4,1.6,cd)).mul(hc.mul(7).add(1)).mul(tsl.step(ofs.w,u.density)));
   const uv=tsl.uv(),x=uv.x.sub(.5).abs().mul(2);const a=tsl.exp(x.mul(x).mul(-4)).mul(tsl.smoothstep(0,.3,uv.y)).mul(tsl.float(1).sub(tsl.smoothstep(.55,1,uv.y))).mul(fade).mul(u.a);
   n.colorNode=u.col.mul(a);n.userData.p58Rain=u;
  }else if(k==='points'||k==='spray'){
   n=new N.PointsNodeMaterial();n.positionNode=tsl.attribute('p58Center','vec3');n.alphaToCoverage=false;
   if(k==='spray'){const a=tsl.attribute('p58PA','vec2'),col=tsl.uniform(new N.Color());n.colorNode=col;n.sizeNode=a.y.mul(1.1);const r=tsl.uv().sub(.5).length().mul(2);n.opacityNode=tsl.float(1).sub(r.mul(r)).max(0).pow(2).mul(tsl.varying(a.x));n.userData.p58Spray=col;}
   else if(m.vertexColors){n.colorNode=tsl.materialColor.rgb.mul(tsl.varying(tsl.attribute('p58Color','vec3')));}
  }else if(k==='sprite')n=new N.SpriteMaterial();else if(k==='line')n=new N.LineBasicMaterial();else n=new N.MeshBasicNodeMaterial();
  // Native TSL translation of glass Fresnel alpha: same fifth-power curve as legacy.
  if(m.userData?.rdxG && n.isNodeMaterial){const a=tsl.uniform(number(m.opacity,.5));n.opacityNode=tsl.mix(a,tsl.float(1),tsl.pow(tsl.float(1).sub(tsl.abs(tsl.dot(tsl.normalView,tsl.positionViewDirection))),5).mul(.9));n.userData.p56Alpha=a;}
  // Native TSL translation of the snow/wet tint and optional foliage motion.
  if(m.userData?.p56Road&&n.isNodeMaterial&&(k==='standard'||k==='physical')){n.roughnessNode=tsl.mix(tsl.materialRoughness,tsl.float(.19),wet.mul(.8));n.emissiveNode=tsl.materialEmissive.add(roadLight.mul(roadMix));}
  const sn=m.userData?.p56Snow;
  if(sn&&n.isNodeMaterial&&k!=='shader'){
   const h=tsl.positionLocal.y.add(sn.hOff).mul(sn.hSc);const c=tsl.materialColor;
   const tint=tsl.mix(c.rgb,tsl.vec3(.86,.9,.95),snow.mul(.78).mul(tsl.smoothstep(.1,.65,h))).mul(tsl.float(1).sub(wet.mul(.18)));
   n.colorNode=tint;
   if(sn.wind){const sw=tsl.attribute('sw','float');const g=tsl.sin(clock.mul(1.25)).add(tsl.sin(clock.mul(2.9).add(tsl.positionLocal.y.mul(5))).mul(.55)).add(tsl.sin(clock.mul(5.3).add(tsl.positionLocal.x.mul(9)).add(tsl.positionLocal.z.mul(7))).mul(.3));n.positionNode=tsl.positionLocal.add(tsl.vec3(g.mul(.022),tsl.abs(g).mul(-.003),g.mul(.014)).mul(sw).mul(wind));}
  }
  return n;
 }
 function getMat(m,obj){if(!m)return null;let q=materials.get(m);if(q&&q.last===epoch)return q.n;const k=kind(m);if(k==='sky')return null;if(k==='shader'){unsupported++;missingShaders.add(m.name||Object.keys(m.uniforms||{}).join(','));return null}const signature=k+'|'+!!m.userData?.rdxG+'|'+!!m.userData?.p56Snow+'|'+!!m.userData?.p56Road;
  if(q&&q.signature!==signature){q.n.dispose();materials.delete(m);q=null}if(!q){q={n:makeMat(m,k),seen:epoch,version:-1,signature};materials.set(m,q)}if(q.last===epoch)return q.n;q.seen=epoch;q.last=epoch;const n=q.n;
  for(const p of PROPS)if(m[p]!==undefined&&p in n)n[p]=m[p];for(const p of COLOR_PROPS)copyColor(n[p],m[p]);if(n.normalScale&&m.normalScale)n.normalScale.copy(m.normalScale);if(n.clearcoatNormalScale&&m.clearcoatNormalScale)n.clearcoatNormalScale.copy(m.clearcoatNormalScale);
  if(k==='standard'&&!m.isMeshStandardMaterial){n.roughness=.84;n.metalness=0;}
  if(k==='points')n.vertexColors=false;
  if(n.userData.p58Rain){const u=n.userData.p58Rain,v=m.uniforms;u.c.value.copy(v.uC.value);u.v.value.copy(v.uV.value);u.t.value=v.uT.value;copyColor(u.col.value,v.uCol.value);u.a.value=v.uA.value;u.density.value=v.uN.value;u.hp.value.copy(v.uHP.value);u.hd.value.copy(v.uHD.value);u.hi.value=v.uHI.value;}
  if(n.userData.p58Spray){copyColor(n.userData.p58Spray.value,m.uniforms.uCol.value);n.sizeAttenuation=true;}
  if(n.userData.p56Alpha)n.userData.p56Alpha.value=number(m.opacity,.5);if(n.userData.p57Lamp){const u=m.uniforms,L=n.userData.p57Lamp;copyColor(L.c.value,u.uCol.value);L.a.value=number(u.uNight.value,0)*number(u.uK?.value,1)*(1-number(u.uWet?.value,0)*.3);}
  let change=q.version!==m.version;for(const p of MAPS){if(!(p in n))continue;const t=getTex(m[p]);if(n[p]!==t){n[p]=t;change=true}}
  // Use the native environment instead of trying to read legacy WebGL render targets.
  if(k==='standard'||k==='physical'){const e=m.userData?.p57Car&&probeReady&&probeMode>0?probe.texture:getTex(m.envMap);if(n.envMap!==e){n.envMap=e;change=true}}
  if(change){n.needsUpdate=true;q.version=m.version}return n;
 }
 function particleGeo(g){let q=particleGeos.get(g);if(!q){const base=new N.PlaneGeometry(1,1),n=new N.InstancedBufferGeometry();n.setIndex(base.index);n.setAttribute('position',base.attributes.position);n.setAttribute('uv',base.attributes.uv);q={n,seen:epoch,attrs:{}};particleGeos.set(g,q);}q.seen=epoch;
  for(const [src,dst] of [['position','p58Center'],['color','p58Color'],['pa','p58PA']]){const a=g.attributes[src];if(!a)continue;let v=q.attrs[dst];if(!v||v.array!==a.array){const n=new N.InstancedBufferAttribute(a.array,a.itemSize,a.normalized);n.setUsage(N.DynamicDrawUsage);q.n.setAttribute(dst,n);v=q.attrs[dst]={array:a.array,n,version:a.version};}else if(v.version!==a.version){v.version=a.version;v.n.needsUpdate=true;}}
  q.n.instanceCount=Math.min(g.attributes.position.count,Number.isFinite(g.drawRange.count)?g.drawRange.count:g.attributes.position.count);stats.particleQuads+=q.n.instanceCount;return q.n;
 }
 function makeObject(o,g,m){if(o.isInstancedMesh){const n=new N.InstancedMesh(g,m,o.instanceMatrix.count);n.instanceMatrix=getAttr(o.instanceMatrix);if(o.instanceColor)n.instanceColor=getAttr(o.instanceColor);return n}if(o.isSkinnedMesh)return null;if(o.isMesh)return new N.Mesh(g,m);if(o.isPoints)return new N.Mesh(g,m);if(o.isSprite)return new N.Sprite(m);if(o.isLineSegments)return new N.LineSegments(g,m);if(o.isLineLoop)return new N.LineLoop(g,m);if(o.isLine)return new N.Line(g,m);if(o.isDirectionalLight)return new N.DirectionalLight();if(o.isHemisphereLight)return new N.HemisphereLight();if(o.isAmbientLight)return new N.AmbientLight();if(o.isPointLight)return new N.PointLight();if(o.isSpotLight)return new N.SpotLight();return null}
 function removeObject(q){scene.remove(q.n);if(q.n.target)scene.remove(q.n.target);if(q.n.isInstancedMesh)q.n.dispose?.();if(q.n.shadow)q.n.shadow.dispose?.();}
 function sync(o){if(!o.visible)return;const isLight=o.isLight,isDrawable=o.isMesh||o.isPoints||o.isLine||o.isSprite;
  if(isLight||isDrawable){let g=null,m=null;if(isDrawable){if(o.isSkinnedMesh){skipped++;return}if(!o.isSprite){g=o.isPoints?particleGeo(o.geometry):getGeo(o.geometry);if(!g){skipped++;return}}if(Array.isArray(o.material)){m=o.material.map(x=>getMat(x,o));if(m.some(x=>!x)){skipped++;return}}else m=getMat(o.material,o);if(!m){if(kind(o.material)!=='sky')skipped++;else for(const ch of o.children||[])sync(ch);return}}
   let q=objects.get(o);if(!q){const n=makeObject(o,g,m);if(!n){skipped++;return}q={n,seen:epoch};objects.set(o,q);scene.add(n);if(n.target)scene.add(n.target);n.matrixAutoUpdate=false}q.seen=epoch;const n=q.n;n.visible=true;if(!q.matrixReady||!n.matrix.equals(o.matrixWorld)){n.matrix.copy(o.matrixWorld);n.matrixWorldNeedsUpdate=true;q.matrixReady=true;}n.renderOrder=o.renderOrder;n.frustumCulled=o.isPoints?false:o.frustumCulled;
   if(isDrawable){if(g)n.geometry=g;n.material=m;const multi=Array.isArray(o.material),um=o.material?.userData;q.isWeather=o.isPoints||(!multi&&o.material.isShaderMaterial&&['rain','spray'].includes(kind(o.material)));q.isRoad=multi?o.material.some(x=>x?.userData?.p56Road):!!um?.p56Road;q.isCar=!!o.userData?.p57CarObject||(multi?o.material.some(x=>x?.userData?.p57Car):!!um?.p57Car);n.castShadow=o.castShadow;n.receiveShadow=o.receiveShadow;if(o.isInstancedMesh){const a=getAttr(o.instanceMatrix);if(n.instanceMatrix!==a||q.instVersion!==o.instanceMatrix.version||n.count!==o.count){n.boundingSphere=null;q.instVersion=o.instanceMatrix.version;}n.count=o.count;n.instanceMatrix=a;n.instanceColor=getAttr(o.instanceColor)||null;}if(o.isSprite){n.center.copy(o.center);n.matrix.decompose(n.position,n.quaternion,n.scale)}}
   if(isLight){n.matrix.decompose(n.position,n.quaternion,n.scale);copyColor(n.color,o.color);copyColor(n.groundColor,o.groundColor);n.intensity=o.intensity*(o.isDirectionalLight||o.isHemisphereLight||o.isAmbientLight?Math.PI:1);if('distance'in n)n.distance=o.distance;if('decay'in n)n.decay=o.decay;if('angle'in n)n.angle=o.angle;if('penumbra'in n)n.penumbra=o.penumbra;n.castShadow=!!o.castShadow&&o.isDirectionalLight;
    if(n.target&&o.target){n.target.position.setFromMatrixPosition(o.target.matrixWorld);n.target.updateMatrixWorld(true)}if(n.shadow&&o.shadow){n.shadow.mapSize.set(Math.min(o.shadow.mapSize.x,options.mobile?1024:2048),Math.min(o.shadow.mapSize.y,options.mobile?1024:2048));let projectionChanged=false;for(const p of ['near','far','left','right','top','bottom','fov'])if(p in o.shadow.camera&&p in n.shadow.camera&&n.shadow.camera[p]!==o.shadow.camera[p]){n.shadow.camera[p]=o.shadow.camera[p];projectionChanged=true;}if(projectionChanged)n.shadow.camera.updateProjectionMatrix();n.shadow.bias=o.shadow.bias;n.shadow.normalBias=o.shadow.normalBias;n.shadow.autoUpdate=false;}}
  }
  for(const ch of o.children||[])sync(ch);
 }
 function sweep(force=false){for(const [o,q] of objects){if(q.seen!==epoch)q.n.visible=false;if(force||epoch-q.seen>90){removeObject(q);objects.delete(o)}}if(force||epoch%90===0)for(const map of [materials,geometries,textures,particleGeos])for(const [o,q] of map)if(force||epoch-q.seen>180){q.n.dispose();map.delete(o)}}
 function cloudSampler(cfg){const src=cfg.cloudNoise;if(!src?.data||!src.width||!src.height||!(cfg.cloudOpacity>.001))return null;
  const {data,width:w,height:h}=src;const fract=x=>x-Math.floor(x),clamp=x=>Math.max(0,Math.min(1,x)),mix=(a,b,t)=>a+(b-a)*t,smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t)};
  function tex(x,y,c){x=fract(x)*w-.5;y=fract(y)*h-.5;const ix=Math.floor(x),iy=Math.floor(y),fx=x-ix,fy=y-iy;const at=(i,j)=>data[(((j+h)%h)*w+(i+w)%w)*4+c]/255;return mix(mix(at(ix,iy),at(ix+1,iy),fx),mix(at(ix,iy+1),at(ix+1,iy+1),fx),fy);}
  function fbm(x,y){const ox=(tex(x*.23+.13,y*.23+.71,1)-.5)*.16,oy=(tex(x*.23+.13,y*.23+.71,2)-.5)*.16;x+=ox;y+=oy;return tex(x,y,0)*.5+tex(x*2.03+.37,y*2.03+.11,0)*.26+tex(x*4.01+.61,y*4.01+.53,1)*.15+tex(x*8.17+.17,y*8.17+.83,1)*.09;}
  const cov=number(cfg.cloudCover,.3),den=number(cfg.cloudDensity,1.2),inten=number(cfg.cloudIntensity,1.5),opacity=number(cfg.cloudOpacity,1),ambient=cfg.cloudAmbient||[.6,.68,.78],sun=cfg.sun||[0,1,0],sc=cfg.sunColor||[1,.94,.85],horizon=cfg.horizon||[.62,.74,.85],th=mix(.62,.26,cov),sdlen=Math.hypot(sun[0]+.0001,sun[2]+.0001),dx=(sun[0]+.0001)/sdlen*mix(.05,.02,clamp(sun[1])),dz=(sun[2]+.0001)/sdlen*mix(.05,.02,clamp(sun[1]));
  return (x,y,z,dot,out)=>{if(y<=-.03)return;const dy=Math.max(0,y),k=clamp(1-Math.acos(clamp(dy))/1.5708),tl=Math.sqrt(36*(dy*dy-1)+6.12*6.12)-6*dy,px=x*tl*1.1,pz=z*tl*1.1,n=fbm(px,pz),a=smooth(th,th+.16,n),cp=Math.max(0,dot);
   if(a>.003){const o=smooth(th,th+.3,fbm(px+dx,pz+dz))+smooth(th,th+.3,fbm(px+dx*2.5,pz+dz*2.5))*.7,lt=Math.exp(-o*2.2*den),thick=clamp((n-th)/.35),ph=1+cp**8*1.4+cp**40*2,edge=(1-a)*cp**6*2.5,hz=(1-dy)**6,blend=a*smooth(-.03,.06,y)*opacity;
    for(let t=0;t<3;t++){const lit=sc[t]*inten*((lt*.85+.08)*ph+edge),amb=ambient[t]*(.42+.3*k)*mix(1,.5,thick*Math.max(0,Math.min(1.4,den-.6)));const cc=mix(amb+lit*mix(1,.55,thick),horizon[t]*1.02,hz*.8);out[t]=mix(out[t],cc,blend);}}
   const t2=Math.sqrt(36*(dy*dy-1)+6.4*6.4)-6*dy,qx=x*t2*.18,qz=z*t2*.18,ci=smooth(.3,.6,tex(qx*.35+.5,qz*2.2+.5,1)*tex(qx*1.1+.2,qz*4+.2,0))*smooth(0,.25,y)*(1-cov*.85)*.3*opacity;
   for(let t=0;t<3;t++)out[t]=mix(out[t],sc[t]*inten*1.05+ambient[t]*.5,ci);
  };
 }
 function environment(cfg){const k=[cfg.time,cfg.weather,...(cfg.sun||[]).map(x=>Math.round(x*10))].join('|');if(k===lastEnv)return;lastEnv=k;const w=options.mobile?256:512,h=w/2,data=new Uint16Array(w*h*4),cloud=cloudSampler(cfg),out=[0,0,0];const z=cfg.zenith||[.05,.15,.35],m=cfg.middle||[.27,.45,.68],b=cfg.horizon||[.62,.74,.85],sun=cfg.sun||[0,1,0],sc=cfg.sunColor||[1,.94,.85];for(let j=0;j<h;j++){const theta=(j+.5)/h*Math.PI,y=Math.cos(theta),sin=Math.sin(theta);for(let i=0;i<w;i++){const phi=(i+.5)/w*2*Math.PI,x=-Math.cos(phi)*sin,zz=Math.sin(phi)*sin,dot=x*sun[0]+y*sun[1]+zz*sun[2];const p=(j*w+i)*4,f=y<0?Math.max(0,1+y*4):Math.min(1,y*2),c=y<0?[.06,.065,.07]:y<.5?b:z,base=y<0?b:m,glow=Math.max(0,dot)**64*.22,disc=Math.max(0,dot)**2200*number(cfg.sunStrength,4);for(let t=0;t<3;t++)out[t]=Math.max(0,c[t]*f+base[t]*(1-f)+sc[t]*(glow+disc));if(cloud)cloud(x,y,zz,dot,out);for(let t=0;t<3;t++)data[p+t]=N.DataUtils.toHalfFloat(Math.max(0,out[t]));data[p+3]=N.DataUtils.toHalfFloat(1);}}
  const t=new N.DataTexture(data,w,h,N.RGBAFormat,N.HalfFloatType);t.mapping=N.EquirectangularReflectionMapping;t.colorSpace=N.LinearSRGBColorSpace;t.minFilter=N.LinearFilter;t.magFilter=N.LinearFilter;t.needsUpdate=true;const old=env;env=t;scene.background=t;scene.environment=t;if(old)old.dispose();}
 function shadowSchedule(update){for(const q of objects.values())if(q.n.isLight&&q.n.shadow){q.n.shadow.autoUpdate=false;q.n.shadow.needsUpdate=!!(update&&q.n.visible&&q.n.castShadow);}}
 function auxiliary(cfg,start){
  const mode=number(cfg.reflection,0),tier=number(cfg.tier,0),wantPlane=mode>=2&&cfg.wet>.03&&cfg.carPos;
  probeMode=mode;
  if(mode!==lastProbeMode){if(!mode){probeReady=false;face=0;}lastProbeMode=mode;}
  if(!wantPlane)planeOn.value=0;
  if(!mode||!cfg.carPos)return false;
  // Do not add expensive auxiliary draws on frames already over CPU submission budget.
  if(epoch>20&&(performance.now()-start>9||number(cfg.frameMs,16.7)>22)&&start-Math.min(lastCube,wantPlane?lastPlane:lastCube)<900)return false;
  const ci=(options.mobile?[90,125,190,300]:[48,75,120,200])[Math.min(3,Math.max(0,tier|0))];
  const pi=(options.mobile?[100,150,250,400]:[55,90,150,250])[Math.min(3,Math.max(0,tier|0))];
  const cubeDue=start-lastCube>=ci,planeDue=wantPlane&&start-lastPlane>=pi;
  if(!cubeDue&&!planeDue)return false;
  const planar=planeDue&&(!cubeDue||(start-lastPlane)/pi>(start-lastCube)/ci);
  const hidden=[];const prev=r.getRenderTarget(),pf=r.getActiveCubeFace(),pm=r.getActiveMipmapLevel(),sh=r.shadowMap.autoUpdate;
  try{
   shadowSchedule(false);
   if(planar){
    const h=cfg.carPos[1]-.74;
    const pos=camera.getWorldPosition(new N.Vector3());if(pos.y<h+.05){planeOn.value=0;lastPlane=start;return false;}
    const ww=Math.max(64,Math.round(cfg.w*cfg.pr*(options.mobile?.23:.38))),hh=Math.max(64,Math.round(cfg.h*cfg.pr*(options.mobile?.23:.38)));
    const key=ww+'x'+hh;if(lastPlaneSize!==key){planeRT.setSize(ww,hh);lastPlaneSize=key;}
    camera.getWorldDirection(dir);up.set(0,1,0).applyQuaternion(camera.getWorldQuaternion(new N.Quaternion()));dir.y*=-1;up.y*=-1;
    mirror.position.set(pos.x,2*h-pos.y,pos.z);mirror.up.copy(up);mirror.lookAt(look.copy(mirror.position).add(dir));mirror.coordinateSystem=r.coordinateSystem;mirror.near=camera.near;mirror.far=Math.min(camera.far,options.mobile?500:850);mirror.fov=camera.fov;mirror.aspect=camera.aspect;mirror.zoom=camera.zoom;mirror.updateProjectionMatrix();mirror.updateMatrixWorld(true);
    for(const q of objects.values())if(q.n.visible&&(q.isRoad||q.isWeather)){hidden.push(q.n);q.n.visible=false;}
    planeOn.value=0;r.setRenderTarget(planeRT);r.render(scene,mirror);mirrorVP.value.multiplyMatrices(mirror.projectionMatrix,mirror.matrixWorldInverse);planeOn.value=1;lastPlane=start;stats.planarPasses++;
   }else{
    if(face===0)probeAnchor.fromArray(cfg.carPos);probeCam.position.copy(probeAnchor);if(probeCam.coordinateSystem!==r.coordinateSystem){probeCam.coordinateSystem=r.coordinateSystem;probeCam.updateCoordinateSystem();}probeCam.updateMatrixWorld(true);
    // Avoid reading the same cube texture while writing one face; exclude reflective cars and roads.
    for(const q of objects.values())if(q.n.visible&&(q.isCar||q.isRoad||q.isWeather)){hidden.push(q.n);q.n.visible=false;}
    r.setRenderTarget(probe,face);r.render(scene,probeCam.children[face]);face=(face+1)%6;if(face===0){probe.texture.needsPMREMUpdate=true;probeReady=true;}lastCube=start;stats.cubeFaces++;
   }
  }finally{r.setRenderTarget(prev,pf,pm);for(const o of hidden)o.visible=true;}
  return true;
 }
 function drawMain(cfg){
  const useBloom=cfg.quality>0&&number(cfg.bloom,0)>.01&&(cfg.qualityLock||(cfg.tier<2&&(!options.mobile||(cfg.tier===0&&epoch>90&&drawMs<10&&number(cfg.frameMs,100)<18))));
  if(useBloom){lastBloomFrame=epoch;if(!post){scenePass=tsl.pass(scene,camera,{samples:0});const c=scenePass.getTextureNode('output');bloomPass=bloom(c,.4,.35,1.3);post=new N.PostProcessing(r,c.add(bloomPass));}bloomPass.strength.value=number(cfg.bloom,.4);bloomPass.threshold.value=number(cfg.threshold,1.3);post.render();}else{if(post&&epoch-lastBloomFrame>180){post.dispose();scenePass.dispose();bloomPass.dispose();post=scenePass=bloomPass=null;}r.render(scene,camera);}stats.bloom=useBloom;
 }
 function show(){if(active)return;active=true;canvas.style.display='block';legacyCanvas.style.visibility='hidden'}
 function hide(){if(!active)return;active=false;canvas.style.display='none';legacyCanvas.style.visibility='';}
 function release(){hide();sweep(true);if(post){post.dispose();scenePass.dispose();bloomPass.dispose();post=scenePass=bloomPass=null;}probe.dispose();planeRT.dispose();face=0;probeReady=false;planeOn.value=0;lastPlaneSize='';lastCube=lastPlane=0;if(env){env.dispose();env=null}lastEnv='';lastShadow=0;lastProbeMode=-1;scene.environment=null;scene.background=null;}
 function dispose(){if(disposed)return;disposed=true;release();r.dispose();canvas.remove()}
 try{await r.init();if(!r.backend?.isWebGPUBackend)throw Error('Native WebGPU adapter not selected');r.outputColorSpace=N.SRGBColorSpace;r.toneMapping=N.ACESFilmicToneMapping;r.shadowMap.enabled=true;r.shadowMap.type=N.PCFShadowMap;const device=r.backend.device;if(device?.lost)device.lost.then(info=>{if(disposed)return;deviceLost=true;hide();options.onError?.(Error('WebGPU device lost: '+info.message))});if(device?.addEventListener)device.addEventListener('uncapturederror',e=>{if(disposed)return;deviceLost=true;hide();options.onError?.(e.error||Error('WebGPU validation failed'))});}catch(e){dispose();throw e}
 function render(old,cam,cfg){if(disposed||deviceLost)throw Error('WebGPU unavailable');const start=performance.now();epoch++;unsupported=0;skipped=0;stats.particleQuads=0;missingShaders.clear();snow.value=number(cfg.snow,0);wet.value=number(cfg.wet,0);wind.value=number(cfg.wind,1);clock.value=number(cfg.clock,0);environment(cfg);probeMode=number(cfg.reflection,0);if(!probeMode)probeReady=false;
  old.updateMatrixWorld();cam.updateMatrixWorld();camera.matrixAutoUpdate=false;camera.matrix.copy(cam.matrixWorld);camera.matrixWorld.copy(cam.matrixWorld);camera.matrixWorldInverse.copy(cam.matrixWorldInverse);camera.near=cam.near;camera.far=cam.far;camera.fov=cam.fov;camera.aspect=cam.aspect;camera.zoom=cam.zoom;camera.filmGauge=cam.filmGauge;camera.filmOffset=cam.filmOffset;camera.view=cam.view;camera.coordinateSystem=r.coordinateSystem;camera.updateProjectionMatrix();camera.updateMatrixWorld(true);
  if(old.fog){const f=old.fog;if(f.isFogExp2){if(!scene.fog?.isFogExp2)scene.fog=new N.FogExp2(0xffffff);scene.fog.density=f.density}else{if(!scene.fog?.isFog)scene.fog=new N.Fog(0xffffff);scene.fog.near=f.near;scene.fog.far=f.far}copyColor(scene.fog.color,f.color)}else scene.fog=null;
  for(const o of old.children)sync(o);sweep();const w=Math.max(1,cfg.w|0),h=Math.max(1,cfg.h|0),pr=Math.max(.5,number(cfg.pr,1));const key=w+'x'+h+'@'+pr.toFixed(3);if(key!==lastSize){r.setPixelRatio(pr);r.setSize(w,h,false);lastSize=key}
  r.toneMappingExposure=number(cfg.exposure,.95);r.shadowMap.enabled=cfg.quality!==0;const shadowOverdue=cfg.quality!==0&&(lastShadow===0||start-lastShadow>(options.mobile?240:160));const aux=shadowOverdue?false:auxiliary(cfg,start);const shadowDue=!aux&&cfg.quality!==0&&(start-lastShadow>=(options.mobile?[33,50,66,100]:[16,33,50,66])[Math.min(3,Math.max(0,cfg.tier|0))]||lastShadow===0);shadowSchedule(shadowDue);if(shadowDue){lastShadow=start;shadowPasses++;}
  drawMain(cfg);show();frames++;drawMs+=(performance.now()-start-drawMs)*.1;const v=r.info.render||{};stats.drawCalls=v.drawCalls??v.calls??0;stats.triangles=v.triangles??0;return stats;
 }
 return {render,hide,release,dispose,get active(){return active},get stats(){return {...stats,frames,unsupported,skipped,objects:objects.size,geometries:geometries.size,textures:textures.size,materials:materials.size,cpuSubmitMs:+drawMs.toFixed(2),shadowPasses,particleGeometries:particleGeos.size,missingShaders:[...missingShaders],revision:N.REVISION,deviceLost}}};
}
