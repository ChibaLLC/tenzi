<script setup lang="ts">
import { withBase } from 'vitepress'
import CopyForAi from './CopyForAi.vue'

const jobs = [
  {
    title: 'Run it',
    text: 'Pick a home for Tenzi and get it going.',
    links: [
      ['What Tenzi does', '/guide/overview'],
      ['Docker', '/guide/docker'],
      ['Cloudflare', '/guide/deploy-cloudflare'],
      ['Something’s wrong', '/reference/troubleshooting'],
    ],
  },
  {
    title: 'Set it up',
    text: 'You’re the admin. Sorry, or congratulations.',
    links: [
      ['Create the first admin', '/admin/first-admin'],
      ['Invite people', '/admin/invite-people'],
      ['Set up email', '/admin/email'],
      ['Page someone at night', '/admin/paging'],
    ],
  },
  {
    title: 'Use it',
    text: 'Tickets, chats and boards, day to day.',
    links: [
      ['Work with tickets', '/use/tickets'],
      ['Answer chats', '/use/support-inbox'],
      ['Plan work', '/use/projects'],
      ['Choose your notifications', '/use/notifications'],
    ],
  },
  {
    title: 'Build on it',
    text: 'There’s an API, and it’s documented.',
    links: [
      ['Choose a way in', '/integrate/'],
      ['Use the API', '/integrate/api'],
      ['Receive webhooks', '/integrate/webhooks'],
      ['Connect an AI assistant', '/integrate/mcp'],
    ],
  },
] as const
</script>

<template>
  <div class="home">
    <header class="top">
      <div class="inner">
        <h1>Read the<br />manual.</h1>
        <p>
          Everything Tenzi does, and how to make it do it. <span class="hint">Press <kbd>/</kbd> to search.</span>
        </p>
        <CopyForAi class="brief" />
      </div>
    </header>
    <div class="inner jobs">
      <section v-for="job in jobs" :key="job.title">
        <h2>{{ job.title }}</h2>
        <p>{{ job.text }}</p>
        <ul>
          <li v-for="[label, link] in job.links" :key="link">
            <a :href="withBase(link)">{{ label }}</a>
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>

<style scoped>
.inner {
  max-width: 80rem;
  margin: 0 auto;
  padding: 0 1.5rem;
}
.top {
  background: var(--tenzi-yellow);
  padding: 4.5rem 0 4rem;
  color: var(--tenzi-ink);
}
h1 {
  font-size: clamp(3.75rem, 13vw, 10.5rem);
  font-weight: 900;
  line-height: 0.88;
  letter-spacing: -0.055em;
}
.top p {
  max-width: 34rem;
  margin-top: 2rem;
  font-size: 1.25rem;
  line-height: 1.4;
}
.brief {
  margin-top: 1.75rem;
}
.hint {
  display: none;
}
kbd {
  border: 1.5px solid currentColor;
  border-radius: 0.375rem;
  padding: 0 0.375rem;
  font-family: inherit;
  font-size: 0.85em;
  font-weight: 700;
  white-space: nowrap;
}
.jobs {
  display: grid;
  gap: 3.5rem 2.5rem;
  padding-top: 4.5rem;
  padding-bottom: 6rem;
}
h2 {
  font-size: 2.25rem;
  font-weight: 850;
  line-height: 1;
  letter-spacing: -0.045em;
}
.jobs p {
  min-height: 3em;
  margin-top: 0.875rem;
  line-height: 1.5;
  color: var(--vp-c-text-2);
}
.jobs ul {
  margin-top: 1rem;
  border-top: 2px solid var(--vp-c-text-1);
}
.jobs a {
  display: block;
  border-bottom: 1px solid var(--vp-c-divider);
  padding: 0.75rem 0;
  font-size: 1.0625rem;
  font-weight: 600;
}
.jobs a:hover {
  color: var(--vp-c-brand-1);
  text-decoration: underline;
  text-underline-offset: 4px;
}
@media (min-width: 40rem) {
  .jobs {
    grid-template-columns: 1fr 1fr;
  }
}
@media (min-width: 60rem) {
  .hint {
    display: inline;
  }
  .top {
    padding: 7rem 0 5.5rem;
  }
  .inner {
    padding-inline: 2rem;
  }
  .jobs {
    grid-template-columns: repeat(4, 1fr);
    padding-top: 4.5rem;
  }
}
</style>
