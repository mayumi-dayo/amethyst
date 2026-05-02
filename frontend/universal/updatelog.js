const updateLogDeps = {
	renderRoute: null
};

function getAboutBackRoute(){
	try{
		return sessionStorage.getItem('about_back_route') || '#settings';
	}catch(e){
		return '#settings';
	}
}

function clearAboutBackRoute(){
	try{ sessionStorage.removeItem('about_back_route'); }catch(e){}
}

export function configureUniversalUpdateLog(config={}){
	Object.assign(updateLogDeps, config);
}

export async function renderUpdateLogView(el){
	el.innerHTML = `
		<div style="width:min(920px,100%);margin:0 auto;padding:24px;max-height:calc(100vh - 48px);overflow:auto;box-sizing:border-box">
			<div style="margin-bottom:16px">
				<button id="update-log-back" class="btn" type="button">Back</button>
			</div>
			<h1>Update Log</h1>
			<p></p>
		</div>
	`;
	el.querySelector('#update-log-back')?.addEventListener('click', ()=>{
		location.hash = getAboutBackRoute();
		clearAboutBackRoute();
		updateLogDeps.renderRoute?.();
	});
}
