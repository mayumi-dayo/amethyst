const eulaDeps = {
	renderRoute: null
};

function getAboutBackRoute(){
	try{
		return sessionStorage.getItem('about_back_route') || '#register';
	}catch(e){
		return '#register';
	}
}

function clearAboutBackRoute(){
	try{ sessionStorage.removeItem('about_back_route'); }catch(e){}
}

export function configureUniversalEula(config={}){
	Object.assign(eulaDeps, config);
}

export async function renderEulaView(el){
	el.innerHTML = `
			<div style="width:min(920px,100%);margin:0 auto;padding:24px;max-height:calc(100vh - 48px);overflow:auto;box-sizing:border-box">
			<div style="margin-bottom:16px">
				<button id="eula-back" class="btn" type="button">Back</button>
			</div>
			<h1>Terms of Service</h1>
            <h2>General Legal Disclaimer</h2>
            <h3>1. General Information</h3>
            <p>

The content provided on Amethyst is for informational, entertainment, and social networking purposes only. While we strive for a vibrant and safe community, Amethyst does not guarantee the accuracy, completeness, or usefulness of any information posted by users.
</p>
<h3>2. User-Generated Content</h3>

By using this platform, you acknowledge that:<br>
    You are solely responsible for the content you post. We do not pre-screen all content but reserve the right to remove material that violates our Community Standards or applicable laws.
    <br><br>
    By posting, you grant Amethyst a non-exclusive, royalty-free license to host and display your content globally.

</p><h3>3. Limitation of Liability</h3><p>

To the maximum extent permitted by law, Amethyst and its affiliates shall not be liable for any indirect, incidental, or consequential damages resulting from:
<br>
    1. Your use or inability to use the platform.
<br>
    2. Unauthorized access to your transmissions or data.
<br>
    3. The conduct or content of any third party on the service.
<br></p>
<h3>4. Jurisdiction and Governing Law</h3><p>

This platform is operated and controlled from British Columbia, Canada.
<br>
    All matters relating to your access to or use of this platform shall be governed by the laws of the Province of British Columbia and the federal laws of Canada applicable therein.
</p>

<h3>5. International Use</h3><p>

Although this platform is accessible worldwide, we make no representation that the service is appropriate or available for use in locations outside of Canada. Users who access the platform from other jurisdictions do so at their own risk and are responsible for compliance with local laws.</p>
			<h1>Community Standards</h1>
			<p style="white-space:pre-line">1. Do not promote, coordinate or engage in harassment. Any type of harassing behaviour, including sexual harassment, ban or block evasion, or coordinating room joins for the purpose of harassing room members (room raiding), is prohibited.

2. Do not threaten to harm another individual or group of people. This includes direct, indirect and suggestive threats. 

3. Do not share or threaten to share the personally identifiable information of an individual without consent. This includes providing services that facilitate doxxing, such as buying or selling doxxes or compiling doxxes for others. 

4. Do not use hate speech or engage in other hateful conduct. This includes the use of hate symbols, imagery and claims that deny the history of mass human atrocities.

Hate speech on Amethyst is any form of expression that either attacks other people or promotes hatred or violence against them based on their protected characteristics as defined by law in British Columbia. (see <a href="https://www2.gov.bc.ca/assets/gov/law-crime-and-justice/criminal-justice/prosecution-service/crown-counsel-policy-manual/hat-1.pdf">amethyst's definition of hate speech</a>)

5. Do not organise, promote or support violent extremism. This also includes coordinating violent acts; glorifying or promoting violence or the perpetrators of violent acts; and promoting conspiracy theories that could encourage or incite violence against others. 

6. Do not create, post, solicit, share, or make attempts to distribute content on Amethyst that depicts, promotes, or attempts to normalize child sexual abuse. This includes manipulated, non-manipulated, or synthetic (artificial intelligence-generated) media involving real, fictional, and/or anthropomorphized children.

This also includes animation, drawing, text and technical commands or prompts to create media depicting child sexual abuse or child sexualisation.

7. If you are under the age of 18, you may not engage in sexual conduct or any other conduct using Amethyst that puts your online or physical safety at risk. This includes consensual sexual interactions between you and other teens of a similar age, as well as any encouragement or coordination of behaviour that may be harmful for you or others, such as vigilantism.

8. Do not engage in any sexual conduct with anyone under the age of 18. This includes soliciting, sharing, or exchanging sexual content.

We report child sexual abuse material (CSAM) and grooming to the centre of child protection of your jurisdiction, which may subsequently work with local law enforcement.

9. Do not make sexually explicit content available to anyone under the age of 18. Amethyst users must be aged 18 or older to view, gain access to or participate in adult sexual content on Amethyst.

room owners must apply an age-restricted label to any channels that contain sexually explicit content involving adults or content involving adults that is shared solely for the purposes of sexual gratification.

Users may not post sexually explicit content in any space that cannot be age-restricted, including in avatars, custom statuses or bios, room banners, room icons, invite splashes, emojis and stickers.

10. Do not share, distribute or create sexually explicit or sexually suggestive content of other people over the age of 18 without the subject’s explicit consent. This includes the non-consensual distribution of intimate media that was created either with or without an individual’s consent. 

11. Do not share content that glorifies, promotes or normalises suicide or other acts of physical self-harm. This includes content that encourages others to cut, burn or starve themselves, as well as content that normalises eating disorders, such as anorexia and bulimia. Self-harm acts or threats used as a form of emotional manipulation or coercion are also prohibited. 

12. Do not upload or share any material depicting violence, gore or animal cruelty, especially with the intention to harass or shock others.</p>
<h1>Privacy Policy</h1>
<p>Amethyst collects the following information from its users:<br><br>1. The current time of your device, in order to display your timezone to other users.<br><br>2. The country in which your IP address is located (Your IP address information is only used for the country check, and does not leave your device.)<br><br>3. Any information you upload or post.</p>
		</div>
	`;
	el.querySelector('#eula-back')?.addEventListener('click', ()=>{
		location.hash = getAboutBackRoute();
		clearAboutBackRoute();
		eulaDeps.renderRoute?.();
	});
}
