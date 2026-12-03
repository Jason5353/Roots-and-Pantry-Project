// The site's "How it works" film, shown to people opening a family invitation. Copied from
// site/public/video/ (the site sends Cross-Origin-Resource-Policy: same-origin, so the app serves its own copy).
// Keep the file and this transcript in step with site/src/pages/how-it-works.astro.
import { raw } from './util.js';

export const howItWorksFilm = () => raw(`<section class="film" aria-labelledby="film-h">
  <h2 id="film-h">See how Roots &amp; Pantry works</h2>
  <figure>
    <video controls preload="none" playsinline poster="/video/how-it-works-poster.webp" width="1920" height="1080" aria-describedby="film-cap">
      <source src="/video/how-it-works.mp4" type="video/mp4">
      <p>Your browser can't play this video. <a href="/video/how-it-works.mp4">Download it (MP4, 14 MB)</a> or read the transcript below.</p>
    </video>
    <figcaption id="film-cap">How Roots &amp; Pantry works, told through the Hartleys, a fictional family. Captions are shown in the video. 75 seconds, with sound.</figcaption>
  </figure>
  <details class="transcript">
    <summary>Read the transcript</summary>
    <p>The Hartley family look at the Roots &amp; Pantry app together in their kitchen.</p>
    <p><b>Voiceover:</b> Meet the Hartleys. Their family recipes all live in Roots &amp; Pantry, the free family recipe app. And when a recipe needs cheese, meat or a jar of chutney, the app shows them exclusive deals from independent producers near home.</p>
    <p>The phone shows a recipe's ingredients with local deals beside them, then a list of deals from local producers.</p>
    <p><b>Voiceover:</b> On Saturday, Nana and Priya head to the market. Helen's farmhouse cheese is 10% off for Roots &amp; Pantry families. They save money, and Helen gains new regulars.</p>
    <p>At a butcher's counter, Dave holds up his phone showing a 10% off code to show at the till.</p>
    <p><b>Voiceover:</b> Dave pops into Tom's butcher's and shows his code on his phone. Better sausages for the family, and new trade for a local shop.</p>
    <p><b>Voiceover:</b> Ruth's jams and chutneys arrive at the door, with the discount already applied to the order. She's found customers she'd never have reached on her own.</p>
    <p>Helen, Tom and Ruth share a cup of tea at the market as they pack up.</p>
    <p><b>Voiceover:</b> For local producers, it's free to list, simple to run, and it brings families to their stalls and shops, not the supermarket. And for the Hartleys? They eat well, spend less, and know exactly who made their dinner.</p>
    <p>The family share dinner with sausages, cheese and chutney. The film ends on the Roots &amp; Pantry logo.</p>
    <p><b>Voiceover:</b> Families save. Local producers grow. Roots &amp; Pantry. Free, forever.</p>
    <p class="note">The Hartleys and the producers are fictional, and the photos are AI-generated. The phone screens are from our demo, with fictional codes. Music: "Cozy Upbeat Acoustic Indie Folk" by octosound (Pixabay).</p>
  </details>
</section>`);
