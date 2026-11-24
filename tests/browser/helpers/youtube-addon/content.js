// Stands in for add-ons such as SponsorBlock and Return YouTube Dislike, which run a content script on YouTube pages.
// It only leaves a mark on the page so that a test can see whether such an add-on got to run.
document.documentElement.setAttribute('data-standin', 'ran:' + location.hostname);
